//! Full "Générer le rapport PDF" flow, from the JSON the interface sends to
//! the PDF written on disk.

use std::path::PathBuf;

use rapport_sanger_lib::{build_report, sanger, write_report, GeneratedReport};

fn temp_pdf(name: &str) -> PathBuf {
    let path = std::env::temp_dir().join(name);
    let _ = std::fs::remove_file(&path);
    path
}

#[test]
fn generates_the_report_from_the_interface_payload() {
    let output = temp_pdf("rapport-sanger-flow.pdf");
    let values = vec![
        serde_json::json!({ "id": "patient_name", "value": "Élise Tremblay" }),
        serde_json::json!({ "id": "patient_id", "value": "CHUM-42" }),
        serde_json::json!({ "id": "result_status", "value": "Résultat Validé" }),
    ];
    let payload = serde_json::json!({ "values": values });
    let args: rapport_sanger_lib::GenerateArgs =
        serde_json::from_value(payload).expect("deserialize UI payload");
    let result: GeneratedReport = write_report(&output, &args.values).expect("write report");

    assert_eq!(result.name, "rapport-sanger-flow.pdf");
    assert_eq!(PathBuf::from(&result.output), output);
    let written = std::fs::read(&output).unwrap();
    assert!(written.starts_with(b"%PDF"));
    let text = sanger::text_of(&written).unwrap();
    assert!(text.contains("Élise Tremblay"));
    assert!(text.contains("CHUM-42"));
    let _ = std::fs::remove_file(&output);
}

#[test]
fn edited_values_replace_the_blanks() {
    let values = vec![
        serde_json::json!({ "id": "result_variant", "value": "c.123A>G" }),
        serde_json::json!({ "id": "result_nm", "value": "NM_000059.4" }),
        serde_json::json!({ "id": "result_c", "value": "123A>G" }),
        serde_json::json!({ "id": "result_sample", "value": "plasma" }),
    ];
    let args: rapport_sanger_lib::GenerateArgs =
        serde_json::from_value(serde_json::json!({ "values": values })).unwrap();
    let built = build_report(&args.values).unwrap();
    let text = sanger::text_of(&built).unwrap();
    assert!(text.contains("Le Variant c.123A>G (NM_000059.4) :c. 123A>G"));
    assert!(text.contains("dans l’échantillon analysé plasma"));
}

#[test]
fn dates_pick_and_print_day_first() {
    let values = vec![
        serde_json::json!({ "id": "patient_birth", "value": "23-06-1998" }),
        serde_json::json!({ "id": "collection_date", "value": "01-12-2026" }),
        serde_json::json!({ "id": "result_date", "value": "2026-12-05" }),
    ];
    let built = build_report(
        &values
            .into_iter()
            .map(|value| serde_json::from_value(value).unwrap())
            .collect::<Vec<rapport_sanger_lib::model::FieldValue>>(),
    )
    .unwrap();
    let text = sanger::text_of(&built).unwrap();
    assert!(text.contains("23-06-1998"));
    assert!(text.contains("01-12-2026"));
    assert!(text.contains("05-12-2026"));
    assert!(!text.contains("2026-12-05"));
}

#[test]
fn previews_selected_image_as_data_url() {
    let icon = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("icons/128x128.png");
    let url = rapport_sanger_lib::preview_data_url(icon.to_str().unwrap()).unwrap();
    assert!(url.starts_with("data:image/png;base64,"));
    assert!(url.len() > "data:image/png;base64,".len());

    let error = rapport_sanger_lib::preview_data_url("/tmp/does-not-exist-sanger-preview.png")
        .expect_err("missing image must fail");
    assert!(error.contains("image introuvable"), "{error}");
}
