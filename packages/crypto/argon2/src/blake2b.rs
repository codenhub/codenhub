//! BLAKE2b (RFC 7693) without a key, and Argon2's variable-length hash H' (RFC 9106, section 3.3).

use crate::wipe::wipe_bytes;

const IV: [u64; 8] = [
    0x6a09_e667_f3bc_c908,
    0xbb67_ae85_84ca_a73b,
    0x3c6e_f372_fe94_f82b,
    0xa54f_f53a_5f1d_36f1,
    0x510e_527f_ade6_82d1,
    0x9b05_688c_2b3e_6c1f,
    0x1f83_d9ab_fb41_bd6b,
    0x5be0_cd19_137e_2179,
];

const SIGMA: [[usize; 16]; 10] = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
    [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
    [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
    [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
    [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
    [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
    [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
    [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
    [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
];

const BLOCK_BYTES: usize = 128;
const ROUNDS: usize = 12;

/// The largest digest BLAKE2b produces, in bytes.
pub const MAX_DIGEST_BYTES: usize = 64;

pub struct Blake2b {
    state: [u64; 8],
    counter: u128,
    buffer: [u8; BLOCK_BYTES],
    buffered: usize,
    digest_bytes: usize,
}

#[inline(always)]
fn mix(v: &mut [u64; 16], a: usize, b: usize, c: usize, d: usize, x: u64, y: u64) {
    v[a] = v[a].wrapping_add(v[b]).wrapping_add(x);
    v[d] = (v[d] ^ v[a]).rotate_right(32);
    v[c] = v[c].wrapping_add(v[d]);
    v[b] = (v[b] ^ v[c]).rotate_right(24);
    v[a] = v[a].wrapping_add(v[b]).wrapping_add(y);
    v[d] = (v[d] ^ v[a]).rotate_right(16);
    v[c] = v[c].wrapping_add(v[d]);
    v[b] = (v[b] ^ v[c]).rotate_right(63);
}

impl Blake2b {
    /// Starts a digest of `digest_bytes` bytes, from 1 to 64.
    pub fn new(digest_bytes: usize) -> Self {
        let mut state = IV;
        state[0] ^= 0x0101_0000 ^ digest_bytes as u64;
        Blake2b { state, counter: 0, buffer: [0; BLOCK_BYTES], buffered: 0, digest_bytes }
    }

    fn compress(&mut self, is_last: bool) {
        let mut message = [0u64; 16];
        for (word, chunk) in message.iter_mut().zip(self.buffer.chunks_exact(8)) {
            let mut value = 0u64;
            for (k, byte) in chunk.iter().enumerate() {
                value |= (*byte as u64) << (8 * k);
            }
            *word = value;
        }
        let mut v = [0u64; 16];
        v[..8].copy_from_slice(&self.state);
        v[8..].copy_from_slice(&IV);
        v[12] ^= self.counter as u64;
        v[13] ^= (self.counter >> 64) as u64;
        if is_last {
            v[14] = !v[14];
        }
        for round in 0..ROUNDS {
            let s = &SIGMA[round % 10];
            mix(&mut v, 0, 4, 8, 12, message[s[0]], message[s[1]]);
            mix(&mut v, 1, 5, 9, 13, message[s[2]], message[s[3]]);
            mix(&mut v, 2, 6, 10, 14, message[s[4]], message[s[5]]);
            mix(&mut v, 3, 7, 11, 15, message[s[6]], message[s[7]]);
            mix(&mut v, 0, 5, 10, 15, message[s[8]], message[s[9]]);
            mix(&mut v, 1, 6, 11, 12, message[s[10]], message[s[11]]);
            mix(&mut v, 2, 7, 8, 13, message[s[12]], message[s[13]]);
            mix(&mut v, 3, 4, 9, 14, message[s[14]], message[s[15]]);
        }
        for i in 0..8 {
            self.state[i] ^= v[i] ^ v[i + 8];
        }
        crate::wipe::wipe_words(&mut message);
        crate::wipe::wipe_words(&mut v);
    }

    pub fn update(&mut self, mut data: &[u8]) {
        while !data.is_empty() {
            // A full buffer is compressed only once more input arrives, so the last block is always
            // the one compressed with the final flag.
            if self.buffered == BLOCK_BYTES {
                self.counter += BLOCK_BYTES as u128;
                self.compress(false);
                self.buffered = 0;
            }
            let take = core::cmp::min(BLOCK_BYTES - self.buffered, data.len());
            self.buffer[self.buffered..self.buffered + take].copy_from_slice(&data[..take]);
            self.buffered += take;
            data = &data[take..];
        }
    }

    /// Writes the digest into `out`, which is `digest_bytes` long, and wipes the state.
    pub fn finalize(&mut self, out: &mut [u8]) {
        self.counter += self.buffered as u128;
        for byte in &mut self.buffer[self.buffered..] {
            *byte = 0;
        }
        self.compress(true);
        let mut bytes = [0u8; MAX_DIGEST_BYTES];
        for (i, word) in self.state.iter().enumerate() {
            bytes[i * 8..i * 8 + 8].copy_from_slice(&word.to_le_bytes());
        }
        out[..self.digest_bytes].copy_from_slice(&bytes[..self.digest_bytes]);
        wipe_bytes(&mut bytes);
        wipe_bytes(&mut self.buffer);
        crate::wipe::wipe_words(&mut self.state);
    }
}

/// H'^T: hashes the concatenated `parts` to `out.len()` bytes, prefixed with that length.
pub fn hash_long(out: &mut [u8], parts: &[&[u8]]) {
    let length = (out.len() as u32).to_le_bytes();
    if out.len() <= MAX_DIGEST_BYTES {
        let mut hasher = Blake2b::new(out.len());
        hasher.update(&length);
        for part in parts {
            hasher.update(part);
        }
        hasher.finalize(out);
        return;
    }
    let mut chain = [0u8; MAX_DIGEST_BYTES];
    let mut hasher = Blake2b::new(MAX_DIGEST_BYTES);
    hasher.update(&length);
    for part in parts {
        hasher.update(part);
    }
    hasher.finalize(&mut chain);
    out[..32].copy_from_slice(&chain[..32]);
    let mut written = 32;
    while out.len() - written > MAX_DIGEST_BYTES {
        let mut next = [0u8; MAX_DIGEST_BYTES];
        let mut hasher = Blake2b::new(MAX_DIGEST_BYTES);
        hasher.update(&chain);
        hasher.finalize(&mut next);
        chain = next;
        wipe_bytes(&mut next);
        out[written..written + 32].copy_from_slice(&chain[..32]);
        written += 32;
    }
    let mut hasher = Blake2b::new(out.len() - written);
    hasher.update(&chain);
    hasher.finalize(&mut out[written..]);
    wipe_bytes(&mut chain);
}
