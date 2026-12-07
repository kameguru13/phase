use std::path::PathBuf;
use std::process;

use draft_core::extraction::extract_all_set_pools;
use engine::database::set_catalog::load_set_catalog_adjacent_to_sets_dir;
use engine::database::{set_gating, CardDatabase};

fn main() {
    let mut args = std::env::args_os().skip(1);
    let mut positionals = Vec::new();
    let mut card_data_path = None;
    while let Some(arg) = args.next() {
        if arg == "--card-data" && card_data_path.is_none() {
            card_data_path = args
                .next()
                .filter(|path| !path.is_empty())
                .map(PathBuf::from);
            if card_data_path.is_none() {
                eprintln!("Error: --card-data requires a file path");
                process::exit(1);
            }
        } else if arg.to_string_lossy().starts_with('-') || positionals.len() == 2 {
            eprintln!("Usage: draft-pool-gen [sets_dir] [output_path] [--card-data PATH]");
            process::exit(1);
        } else {
            positionals.push(PathBuf::from(arg));
        }
    }
    let card_data_path =
        card_data_path.unwrap_or_else(|| PathBuf::from("client/public/card-data.json"));

    let sets_dir = positionals
        .first()
        .cloned()
        .unwrap_or_else(|| PathBuf::from("data/mtgjson/sets"));

    let output_path = positionals
        .get(1)
        .cloned()
        .unwrap_or_else(|| PathBuf::from("client/public/draft-pools.json"));

    if !sets_dir.exists() {
        eprintln!(
            "Error: Sets directory not found at {}.\n\
             Run ./scripts/fetch-draft-sets.sh first to download MTGJSON set data.",
            sets_dir.display()
        );
        process::exit(1);
    }

    let card_db = match CardDatabase::from_export(&card_data_path) {
        Ok(db) if db.face_iter().next().is_some() => db,
        Ok(_) => {
            eprintln!(
                "Error: card-data export is empty at {}",
                card_data_path.display()
            );
            process::exit(1);
        }
        Err(e) => {
            eprintln!(
                "Error loading card-data export {}: {e}",
                card_data_path.display()
            );
            process::exit(1);
        }
    };

    let mut pools = match extract_all_set_pools(&sets_dir, Some(&card_db)) {
        Ok(p) => p,
        Err(e) => {
            eprintln!("Error extracting set pools: {e}");
            process::exit(1);
        }
    };

    // Release-gate: drop gated sets so they can't be drafted. Sets past their
    // MTGJSON release date are auto-unlocked. See `engine::database::set_gating`.
    let set_catalog = load_set_catalog_adjacent_to_sets_dir(&sets_dir);
    let gated_sets = set_gating::resolve_gated_sets(&set_catalog);
    if !gated_sets.is_empty() {
        let before = pools.len();
        pools.retain(|code, _| !set_gating::is_set_gated(code, &gated_sets));
        eprintln!(
            "Set gating active: excluded {} draftable set(s)",
            before - pools.len()
        );
    }

    if pools.is_empty() {
        eprintln!(
            "Warning: no draftable sets found in {}. \
             Ensure the directory contains MTGJSON per-set JSON files.",
            sets_dir.display()
        );
        process::exit(1);
    }

    let json = match serde_json::to_string_pretty(&pools) {
        Ok(j) => j,
        Err(e) => {
            eprintln!("Error serializing draft pools: {e}");
            process::exit(1);
        }
    };

    if let Some(parent) = output_path.parent() {
        if !parent.exists() {
            if let Err(e) = std::fs::create_dir_all(parent) {
                eprintln!("Error creating output directory: {e}");
                process::exit(1);
            }
        }
    }

    if let Err(e) = std::fs::write(&output_path, &json) {
        eprintln!("Error writing {}: {e}", output_path.display());
        process::exit(1);
    }

    eprintln!(
        "Extracted {} sets, wrote {} ({} bytes)",
        pools.len(),
        output_path.display(),
        json.len()
    );
}
