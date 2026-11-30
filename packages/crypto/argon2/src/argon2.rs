//! Argon2id, version 0x13 (RFC 9106), over memory the caller provides.

use crate::blake2b::{hash_long, Blake2b};
use crate::wipe::{wipe_bytes, wipe_words};

pub const BLOCK_WORDS: usize = 128;
pub const BLOCK_BYTES: usize = BLOCK_WORDS * 8;
const SYNC_POINTS: u32 = 4;
const ADDRESSES_PER_BLOCK: u32 = BLOCK_WORDS as u32;
const VERSION: u32 = 0x13;
const ARGON2ID: u32 = 2;

pub type Block = [u64; BLOCK_WORDS];

pub struct Inputs<'a> {
    pub password: &'a [u8],
    pub salt: &'a [u8],
    pub secret: &'a [u8],
    pub associated_data: &'a [u8],
    pub memory_kib: u32,
    pub passes: u32,
    pub lanes: u32,
}

/// The number of blocks Argon2 uses for `memory_kib` and `lanes`: m rounded down to a multiple of 4p.
pub fn block_count(memory_kib: u32, lanes: u32) -> u32 {
    let unit = SYNC_POINTS * lanes;
    (memory_kib / unit) * unit
}

#[inline(always)]
fn blamka(a: u64, b: u64) -> u64 {
    let product = (a & 0xffff_ffff).wrapping_mul(b & 0xffff_ffff);
    a.wrapping_add(b).wrapping_add(product.wrapping_mul(2))
}

#[inline(always)]
fn mix(v: &mut Block, a: usize, b: usize, c: usize, d: usize) {
    v[a] = blamka(v[a], v[b]);
    v[d] = (v[d] ^ v[a]).rotate_right(32);
    v[c] = blamka(v[c], v[d]);
    v[b] = (v[b] ^ v[c]).rotate_right(24);
    v[a] = blamka(v[a], v[b]);
    v[d] = (v[d] ^ v[a]).rotate_right(16);
    v[c] = blamka(v[c], v[d]);
    v[b] = (v[b] ^ v[c]).rotate_right(63);
}

#[inline(always)]
fn permute(v: &mut Block, i: &[usize; 16]) {
    mix(v, i[0], i[4], i[8], i[12]);
    mix(v, i[1], i[5], i[9], i[13]);
    mix(v, i[2], i[6], i[10], i[14]);
    mix(v, i[3], i[7], i[11], i[15]);
    mix(v, i[0], i[5], i[10], i[15]);
    mix(v, i[1], i[6], i[11], i[12]);
    mix(v, i[2], i[7], i[8], i[13]);
    mix(v, i[3], i[4], i[9], i[14]);
}

/// The compression function G, writing `G(previous, reference)` into `next`, XORed into what `next`
/// already holds when `xor_into_next` is set (every pass after the first, in version 0x13).
fn fill_block(previous: &Block, reference: &Block, next: &mut Block, xor_into_next: bool) {
    let mut r = [0u64; BLOCK_WORDS];
    for i in 0..BLOCK_WORDS {
        r[i] = previous[i] ^ reference[i];
    }
    let mut keep = r;
    if xor_into_next {
        for i in 0..BLOCK_WORDS {
            keep[i] ^= next[i];
        }
    }
    for row in 0..8 {
        let base = row * 16;
        let mut indexes = [0usize; 16];
        for (k, index) in indexes.iter_mut().enumerate() {
            *index = base + k;
        }
        permute(&mut r, &indexes);
    }
    for column in 0..8 {
        let base = column * 2;
        let mut indexes = [0usize; 16];
        for k in 0..8 {
            indexes[2 * k] = base + 16 * k;
            indexes[2 * k + 1] = base + 16 * k + 1;
        }
        permute(&mut r, &indexes);
    }
    for i in 0..BLOCK_WORDS {
        next[i] = keep[i] ^ r[i];
    }
    wipe_words(&mut r);
    wipe_words(&mut keep);
}

fn block_from_bytes(bytes: &[u8; BLOCK_BYTES], block: &mut Block) {
    for (i, word) in block.iter_mut().enumerate() {
        let mut chunk = [0u8; 8];
        chunk.copy_from_slice(&bytes[i * 8..i * 8 + 8]);
        *word = u64::from_le_bytes(chunk);
    }
}

fn block_to_bytes(block: &Block, bytes: &mut [u8; BLOCK_BYTES]) {
    for (i, word) in block.iter().enumerate() {
        bytes[i * 8..i * 8 + 8].copy_from_slice(&word.to_le_bytes());
    }
}

struct Shape {
    lanes: u32,
    lane_length: u32,
    segment_length: u32,
    blocks: u32,
    passes: u32,
}

struct Position {
    pass: u32,
    slice: u32,
    index: u32,
}

/// Maps the pseudo-random J1 to a block index within the reference lane (RFC 9106, section 3.4.1.2).
fn reference_index(shape: &Shape, position: &Position, j1: u32, is_same_lane: bool) -> u32 {
    let area = if position.pass == 0 {
        if position.slice == 0 {
            position.index - 1
        } else if is_same_lane {
            position.slice * shape.segment_length + position.index - 1
        } else if position.index == 0 {
            position.slice * shape.segment_length - 1
        } else {
            position.slice * shape.segment_length
        }
    } else if is_same_lane {
        shape.lane_length - shape.segment_length + position.index - 1
    } else if position.index == 0 {
        shape.lane_length - shape.segment_length - 1
    } else {
        shape.lane_length - shape.segment_length
    };
    let mut relative = j1 as u64;
    relative = (relative * relative) >> 32;
    let relative = area as u64 - 1 - ((area as u64 * relative) >> 32);
    let start = if position.pass != 0 && position.slice != SYNC_POINTS - 1 {
        (position.slice + 1) * shape.segment_length
    } else {
        0
    };
    ((start as u64 + relative) % shape.lane_length as u64) as u32
}

fn next_addresses(address: &mut Block, input: &mut Block) {
    let zero = [0u64; BLOCK_WORDS];
    input[6] += 1;
    fill_block(&zero, input, address, false);
    let first = *address;
    fill_block(&zero, &first, address, false);
}

/// Fills one segment. `memory` holds every block, lane after lane.
///
/// # Safety
/// `memory` points to `shape.blocks` blocks the caller owns exclusively.
unsafe fn fill_segment(memory: *mut Block, shape: &Shape, pass: u32, slice: u32, lane: u32) {
    let is_data_independent = pass == 0 && slice < SYNC_POINTS / 2;
    let mut address = [0u64; BLOCK_WORDS];
    let mut input = [0u64; BLOCK_WORDS];
    if is_data_independent {
        input[0] = pass as u64;
        input[1] = lane as u64;
        input[2] = slice as u64;
        input[3] = shape.blocks as u64;
        input[4] = shape.passes as u64;
        input[5] = ARGON2ID as u64;
    }
    let mut start_index = 0;
    if pass == 0 && slice == 0 {
        start_index = 2;
        if is_data_independent {
            next_addresses(&mut address, &mut input);
        }
    }
    let mut current = lane * shape.lane_length + slice * shape.segment_length + start_index;
    let mut previous = if current % shape.lane_length == 0 {
        current + shape.lane_length - 1
    } else {
        current - 1
    };
    for index in start_index..shape.segment_length {
        if current % shape.lane_length == 1 {
            previous = current - 1;
        }
        let pseudo_random = if is_data_independent {
            if index % ADDRESSES_PER_BLOCK == 0 {
                next_addresses(&mut address, &mut input);
            }
            address[(index % ADDRESSES_PER_BLOCK) as usize]
        } else {
            (*memory.add(previous as usize))[0]
        };
        let reference_lane = if pass == 0 && slice == 0 {
            lane
        } else {
            ((pseudo_random >> 32) % shape.lanes as u64) as u32
        };
        let position = Position { pass, slice, index };
        let reference = reference_index(shape, &position, pseudo_random as u32, reference_lane == lane);
        let reference_block = *memory.add((shape.lane_length * reference_lane + reference) as usize);
        let previous_block = *memory.add(previous as usize);
        fill_block(&previous_block, &reference_block, &mut *memory.add(current as usize), pass != 0);
        current += 1;
        previous += 1;
    }
    wipe_words(&mut address);
    wipe_words(&mut input);
}

/// Derives `out.len()` bytes. Parameters are checked by the caller.
///
/// # Safety
/// `memory` points to `block_count(inputs.memory_kib, inputs.lanes)` blocks the caller owns exclusively.
pub unsafe fn derive(inputs: &Inputs, memory: *mut Block, out: &mut [u8]) {
    let blocks = block_count(inputs.memory_kib, inputs.lanes);
    let shape = Shape {
        lanes: inputs.lanes,
        lane_length: blocks / inputs.lanes,
        segment_length: blocks / inputs.lanes / SYNC_POINTS,
        blocks,
        passes: inputs.passes,
    };

    let mut seed = [0u8; 72];
    let mut hasher = Blake2b::new(64);
    for value in [inputs.lanes, out.len() as u32, inputs.memory_kib, inputs.passes, VERSION, ARGON2ID] {
        hasher.update(&value.to_le_bytes());
    }
    for field in [inputs.password, inputs.salt, inputs.secret, inputs.associated_data] {
        hasher.update(&(field.len() as u32).to_le_bytes());
        hasher.update(field);
    }
    hasher.finalize(&mut seed[..64]);

    let mut bytes = [0u8; BLOCK_BYTES];
    for lane in 0..shape.lanes {
        for column in 0..2u32 {
            seed[64..68].copy_from_slice(&column.to_le_bytes());
            seed[68..72].copy_from_slice(&lane.to_le_bytes());
            hash_long(&mut bytes, &[&seed]);
            block_from_bytes(&bytes, &mut *memory.add((lane * shape.lane_length + column) as usize));
        }
    }
    wipe_bytes(&mut seed);

    for pass in 0..shape.passes {
        for slice in 0..SYNC_POINTS {
            for lane in 0..shape.lanes {
                fill_segment(memory, &shape, pass, slice, lane);
            }
        }
    }

    let mut last = *memory.add((shape.lane_length - 1) as usize);
    for lane in 1..shape.lanes {
        let block = &*memory.add((lane * shape.lane_length + shape.lane_length - 1) as usize);
        for i in 0..BLOCK_WORDS {
            last[i] ^= block[i];
        }
    }
    block_to_bytes(&last, &mut bytes);
    hash_long(out, &[&bytes]);
    wipe_bytes(&mut bytes);
    wipe_words(&mut last);
    for i in 0..blocks as usize {
        wipe_words(&mut *memory.add(i));
    }
}
