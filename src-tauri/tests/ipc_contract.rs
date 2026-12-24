//! Locks the JSON contract used by the interface for `generate_report`.

use rapport_sanger_lib::GenerateArgs;

#[test]
fn accepts_the_interface_payload() {
    let json = r#"{
        "values": [
            { "id": "patient_name", "value": "Élise Tremblay" },
            { "id": "result_status", "value": "Résultat Validé" }
        ]
    }"#;
    let args: GenerateArgs = serde_json::from_str(json).expect("payload sent by app.js");
    assert_eq!(args.values.len(), 2);
    assert_eq!(args.values[1].value, "Résultat Validé");
}

#[test]
fn keeps_accepting_the_legacy_field_name() {
    let json = r#"{"fields": [{"id": "patient_id", "value": "CHUM-42"}]}"#;
    let args: GenerateArgs = serde_json::from_str(json).expect("`fields` alias");
    assert_eq!(args.values.len(), 1);
    assert_eq!(args.values[0].id, "patient_id");
}

#[test]
fn rejects_a_missing_value_list() {
    let json = r#"{}"#;
    assert!(serde_json::from_str::<GenerateArgs>(json).is_err());
}
