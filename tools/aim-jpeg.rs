//! One-shot adapter for the pinned p3-assets integer JPEG decoder. Instantiate
//! one module per image so that both input and output are reclaimed together.
#![allow(dead_code)]

#[path = "../upstream/patrician3-reimpl/reimpl/p3-assets/src"]
mod upstream {
    pub mod aim;
}

#[no_mangle]
pub extern "C" fn allocate(length: usize) -> *mut u8 {
    Box::leak(vec![0; length].into_boxed_slice()).as_mut_ptr()
}

#[no_mangle]
pub unsafe extern "C" fn decode(input: *const u8, length: usize) -> *const u8 {
    let bytes = std::slice::from_raw_parts(input, length);
    if bytes.get(41) != Some(&0x1e) {
        return std::ptr::null();
    }
    match upstream::aim::decode(bytes) {
        Ok(image) => Box::leak(image.pixels.into_boxed_slice()).as_ptr(),
        Err(_) => std::ptr::null(),
    }
}
