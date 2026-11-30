//! Zeroing that the optimizer cannot remove as a dead store.

use core::ptr::write_volatile;
use core::sync::atomic::{compiler_fence, Ordering};

pub fn wipe_bytes(bytes: &mut [u8]) {
    for byte in bytes.iter_mut() {
        // SAFETY: `byte` is a valid, aligned, exclusive reference.
        unsafe { write_volatile(byte, 0) };
    }
    compiler_fence(Ordering::SeqCst);
}

pub fn wipe_words(words: &mut [u64]) {
    for word in words.iter_mut() {
        // SAFETY: `word` is a valid, aligned, exclusive reference.
        unsafe { write_volatile(word, 0) };
    }
    compiler_fence(Ordering::SeqCst);
}

/// How much stack below the caller `scrub_stack` zeroes, in bytes: several times what a derivation's
/// deepest frames use, which hold copies of blocks and hash states.
const SCRUB_BYTES: usize = 64 * 1024;

/// Zeroes the stack a derivation used below the caller's frame. Rust moves values by copying them, so a
/// hash state or block can leave copies on the stack that no wipe of the original reaches.
#[inline(never)]
pub fn scrub_stack() {
    let mut area = [0u8; SCRUB_BYTES];
    wipe_bytes(&mut area);
    core::hint::black_box(&area);
}
