//! The WebAssembly core of `@codenhub/crypto`: Argon2id (RFC 9106, version 0x13) with no crates.
//!
//! The module imports nothing and exports its memory and two functions. JavaScript calls `reserve` with
//! the input length and the cost, writes the inputs at the returned offset, calls `argon2id`, reads the
//! derived key from after the inputs, and zeroes the whole input area. `argon2id` zeroes the password,
//! the secret, and every block it used before it returns.
//!
//! Memory layout from the aligned heap base: the input area (password, salt, secret, associated data,
//! then the output), padded to a whole block, followed by the blocks.

#![no_std]

mod argon2;
mod blake2b;
mod wipe;

use argon2::{block_count, derive, Block, Inputs, BLOCK_BYTES};
use core::arch::wasm32;

const PAGE_BYTES: u64 = 65_536;
const MIN_SALT_BYTES: u32 = 8;
const MIN_OUTPUT_BYTES: u32 = 4;
const MAX_LANES: u32 = 0x00ff_ffff;

/// `argon2id` returned: the key is written.
const OK: u32 = 0;
/// `argon2id` or `reserve` was given parameters RFC 9106 does not allow.
const INVALID_PARAMETERS: u32 = 1;
/// The memory could not grow to what the parameters need.
const OUT_OF_MEMORY: u32 = 2;

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    wasm32::unreachable()
}

extern "C" {
    static __heap_base: u8;
}

fn align_up(value: u64) -> u64 {
    let unit = BLOCK_BYTES as u64;
    value.div_ceil(unit) * unit
}

fn base() -> u64 {
    // SAFETY: only the address of the linker-defined symbol is taken.
    align_up(unsafe { &__heap_base as *const u8 as usize } as u64)
}

/// Also refuses more than 2 GiB of blocks: `pointer::add` past `isize::MAX` bytes, which is 2^31 - 1 on
/// wasm32, is undefined behavior, and only a limit raised far past its default reaches it.
fn is_valid_cost(memory_kib: u32, passes: u32, lanes: u32) -> bool {
    lanes >= 1
        && lanes <= MAX_LANES
        && passes >= 1
        && memory_kib as u64 >= 8 * lanes as u64
        && block_count(memory_kib, lanes) as u64 * BLOCK_BYTES as u64 <= isize::MAX as u64
}

fn blocks_offset(input_bytes: u32) -> u64 {
    base() + align_up(input_bytes as u64)
}

/// Grows the memory so `input_bytes` of input and the blocks for this cost fit, and returns the offset to
/// write the inputs at, or 0 when the parameters are invalid or the memory cannot grow.
#[no_mangle]
pub extern "C" fn reserve(input_bytes: u32, memory_kib: u32, lanes: u32) -> u32 {
    if !is_valid_cost(memory_kib, 1, lanes) {
        return 0;
    }
    let end = blocks_offset(input_bytes) + block_count(memory_kib, lanes) as u64 * BLOCK_BYTES as u64;
    if end > u32::MAX as u64 {
        return 0;
    }
    let size = wasm32::memory_size(0) as u64 * PAGE_BYTES;
    if end > size {
        let pages = (end - size).div_ceil(PAGE_BYTES);
        if wasm32::memory_grow(0, pages as usize) == usize::MAX {
            return 0;
        }
    }
    base() as u32
}

/// Derives `output_bytes` bytes from the inputs `reserve` placed, in this order from its offset:
/// password, salt, secret, associated data, then room for the output.
#[no_mangle]
pub extern "C" fn argon2id(
    password_bytes: u32,
    salt_bytes: u32,
    secret_bytes: u32,
    associated_bytes: u32,
    output_bytes: u32,
    memory_kib: u32,
    passes: u32,
    lanes: u32,
) -> u32 {
    if !is_valid_cost(memory_kib, passes, lanes) || salt_bytes < MIN_SALT_BYTES || output_bytes < MIN_OUTPUT_BYTES {
        return INVALID_PARAMETERS;
    }
    let lengths = [password_bytes, salt_bytes, secret_bytes, associated_bytes, output_bytes];
    let input_bytes: u64 = lengths.iter().map(|&n| n as u64).sum();
    if input_bytes > u32::MAX as u64 {
        return INVALID_PARAMETERS;
    }
    let end = blocks_offset(input_bytes as u32) + block_count(memory_kib, lanes) as u64 * BLOCK_BYTES as u64;
    if end > wasm32::memory_size(0) as u64 * PAGE_BYTES {
        return OUT_OF_MEMORY;
    }
    let start = base() as usize;
    // SAFETY: `reserve` grew the memory past `end`, the module is single-threaded, and nothing else
    // holds a reference into this region while the call runs.
    unsafe {
        let mut offsets = [0usize; 5];
        let mut at = start;
        for (i, &length) in lengths.iter().enumerate() {
            offsets[i] = at;
            at += length as usize;
        }
        let field = |i: usize| core::slice::from_raw_parts_mut(offsets[i] as *mut u8, lengths[i] as usize);
        let inputs = Inputs {
            password: field(0),
            salt: field(1),
            secret: field(2),
            associated_data: field(3),
            memory_kib,
            passes,
            lanes,
        };
        let memory = blocks_offset(input_bytes as u32) as usize as *mut Block;
        derive(&inputs, memory, field(4));
        wipe::wipe_bytes(field(0));
        wipe::wipe_bytes(field(2));
    }
    wipe::scrub_stack();
    OK
}
