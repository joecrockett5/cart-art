//! The cart renderer. Placeholder until Phase 2 (track A).

/// The renderer's API version, bumped whenever the WASM surface changes.
pub const API_VERSION: u32 = 0;

#[cfg(test)]
mod tests {
    #[test]
    fn api_version_is_set() {
        assert_eq!(super::API_VERSION, 0);
    }
}
