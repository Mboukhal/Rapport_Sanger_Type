//! End-to-end checks of the Sanger report generator against the embedded
//! template `resources/Rapport Sanger Type.pdf`.

use lopdf::{Document, Object};
use rapport_sanger_lib::model::FieldValue;
use rapport_sanger_lib::{build_report, sanger};

fn value(id: &str, value: &str) -> FieldValue {
    FieldValue {
        id: id.to_string(),
        value: value.to_string(),
    }
}

fn tiny_png(path: &std::path::Path) {
    let file = std::fs::File::create(path).unwrap();
    let writer = std::io::BufWriter::new(file);
    let mut encoder = png::Encoder::new(writer, 2, 2);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    let mut writer = encoder.write_header().unwrap();
    let pixels = [
        255u8, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255,
    ];
    writer.write_image_data(&pixels).unwrap();
    writer.finish().unwrap();
}

#[test]
fn template_exposes_all_sanger_fields() {
    let fields = sanger::template_fields();
    let ids: Vec<&str> = fields.iter().map(|field| field.id.as_str()).collect();
    for expected in [
        "patient_name",
        "patient_id",
        "patient_birth",
        "collection_date",
        "clinician",
        "result_date",
        "sample_type",
        "indication",
        "variant_target_name",
        "variant_target_nm",
        "variant_target_c",
        "result_nm",
        "result_note",
        "result_sample",
        "conclusion_c",
        "conclusion_sample",
        "image_electrophorogram",
        "image_sequence",
        "image_primer",
        "result_status",
    ] {
        assert!(ids.contains(&expected), "missing field {expected}");
    }
    assert!(!ids.contains(&"image_signature"), "signature image field must be removed");
    let status = fields
        .iter()
        .find(|field| field.id == "result_status")
        .unwrap();
    assert_eq!(status.kind, "choice");
    assert!(status.options.contains(&"Résultat Validé".to_string()));
    assert!(status
        .options
        .contains(&"Résultat Non Validé".to_string()));
}

#[test]
fn blank_template_copies_to_a_three_page_pdf() {
    let built = build_report(&[]).expect("blank report");
    assert!(built.starts_with(b"%PDF"));
    let doc = Document::load_mem(&built).expect("valid PDF");
    assert_eq!(doc.get_pages().len(), 3);
}

#[test]
fn upgrades_the_template_header_image() {
    let built = build_report(&[]).expect("blank report");
    let doc = Document::load_mem(&built).expect("valid PDF");
    let sizes: Vec<(i64, i64)> = doc
        .objects
        .values()
        .filter_map(|object| {
            let Object::Stream(stream) = object else {
                return None;
            };
            if stream.dict.get(b"Subtype").ok()?.as_name().ok()? != b"Image" {
                return None;
            }
            let width = stream.dict.get(b"Width").ok()?.as_i64().ok()?;
            let height = stream.dict.get(b"Height").ok()?.as_i64().ok()?;
            Some((width, height))
        })
        .collect();
    assert!(sizes.contains(&(1962, 195)), "missing high-res header: {sizes:?}");
    assert!(!sizes.contains(&(654, 65)), "low-res header still present: {sizes:?}");
}

#[test]
fn fills_patient_and_analysis_values() {
    let values = vec![
        value("patient_name", "Élise Tremblay"),
        value("patient_id", "CHUM-42"),
        value("patient_birth", "1998-06-23"),
        value("collection_date", "2026-10-15"),
        value("clinician", "Dr Jean Roy"),
        value("result_date", "2026-10-20"),
        value("sample_type", "Sang périphérique"),
        value("indication", "Suspicion de mutation"),
        value("variant_target_name", "BRCA1"),
        value("variant_target_nm", "NM_007294.4"),
        value("variant_target_c", "c.68_69delAG"),
        value("result_nm", "NM_007294.4"),
        value("result_c", "68_69delAG"),
        value("result_sample", "sang du patient"),
        value("conclusion_c", "68_69delAG"),
        value("conclusion_sample", "sang du patient"),
    ];
    let built = build_report(&values).expect("filled report");
    let text = sanger::text_of(&built).expect("text extraction");

    assert!(text.contains("Élise Tremblay"));
    assert!(text.contains("CHUM-42"));
    assert!(text.contains("23-06-1998"), "birth date day-first");
    assert!(text.contains("15-10-2026"), "collection date day-first");
    assert!(text.contains("20-10-2026"), "result date day-first");
    assert!(text.contains("Dr Jean Roy"));
    assert!(text.contains("Sang périphérique"));
    assert!(text.contains("Suspicion de mutation"));
    assert!(text.contains("BRCA1 (NM_007294.4) :"));
    assert!(text.contains("C. c.68_69delAG"), "target variant keeps its « C. » prefix");
    assert!(text.contains("c.68_69delAG"));
    assert!(text.contains("Le Variant BRCA1 (NM_007294.4) :c. 68_69delAG"));
    assert!(text.contains("dans l’échantillon analysé sang du patient"));
    assert!(text.contains("La mutation c68_69delAG du gène BRCA1 sang du patient"));
}

#[test]
fn empty_result_sample_does_not_fall_back_to_sample_type() {
    // The interface leaves RÉSULTAT/CONCLUSION « échantillon » blank when the
    // user does not type one; the PDF must match instead of printing the
    // sample type in its place.
    let values = vec![
        value("sample_type", "Sang périphérique"),
        value("variant_target_name", "BRCA1"),
        value("variant_target_nm", "NM_007294.4"),
        value("variant_target_c", "c.68_69delAG"),
    ];
    let built = build_report(&values).expect("filled report");
    let text = sanger::text_of(&built).expect("text extraction");
    assert!(text.contains("Sang périphérique"), "sample type stays in its own cell");
    assert!(
        !text.contains("dans l’échantillon analysé Sang périphérique"),
        "result_sample must not be filled from sample_type"
    );
}

#[test]
fn result_and_conclusion_samples_are_independent() {
    let values = vec![
        value("variant_target_name", "BRCA1"),
        value("result_sample", "plasma"),
        value("conclusion_sample", "sérum"),
    ];
    let built = build_report(&values).expect("filled report");
    let text = sanger::text_of(&built).expect("text extraction");
    assert!(text.contains("dans l’échantillon analysé plasma"));
    assert!(text.contains("du gène BRCA1 sérum dans le prélèvement analysée."));
}

#[test]
fn result_note_sits_before_the_sample() {
    let values = vec![
        value("variant_target_name", "BRCA1"),
        value("variant_target_nm", "NM_007294.4"),
        value("variant_target_c", "c.68_69delAG"),
        value("result_note", "pathogène"),
        value("result_sample", "plasma"),
    ];
    let built = build_report(&values).expect("filled report");
    let text = sanger::text_of(&built).expect("text extraction");
    assert!(text.contains("pathogène détectée dans l’échantillon analysé plasma"));
}

#[test]
fn embeds_png_images_inside_their_slots() {
    let path = std::env::temp_dir().join("rapport-sanger-test-image.png");
    tiny_png(&path);
    let values = vec![
        value("image_electrophorogram", path.to_str().unwrap()),
        value("image_sequence", path.to_str().unwrap()),
    ];
    let built = build_report(&values).expect("report with images");
    let doc = Document::load_mem(&built).expect("valid PDF");
    assert_eq!(doc.get_pages().len(), 3);

    let mut images = 0;
    for (_, page_id) in doc.get_pages() {
        let page = doc.get_object(page_id).unwrap().as_dict().unwrap();
        if let Ok(Object::Dictionary(resources)) = page.get(b"Resources") {
            if let Ok(Object::Dictionary(xobjects)) = resources.get(b"XObject") {
                images += xobjects
                    .iter()
                    .filter(|(name, _)| name.starts_with(b"SangerImg"))
                    .count();
            }
        }
    }
    assert_eq!(images, 2, "two image XObjects added to page resources");

    let _ = std::fs::remove_file(&path);
}

#[test]
fn marks_the_selected_validation_checkbox() {
    let validated = build_report(&[value("result_status", "Résultat Validé")]).unwrap();
    let doc = Document::load_mem(&validated).unwrap();
    let page3 = *doc.get_pages().get(&3).unwrap();
    let page = doc.get_object(page3).unwrap().as_dict().unwrap();
    let content_id = match page.get(b"Contents").unwrap() {
        Object::Reference(id) => *id,
        _ => panic!("page content reference"),
    };
    let content = String::from_utf8_lossy(
        &doc.get_object(content_id)
            .unwrap()
            .as_stream()
            .unwrap()
            .get_plain_content()
            .unwrap(),
    )
    .into_owned();
    assert!(content.contains("197.00 372.15 m"));
    assert!(!content.contains("197.75 282.13 m"));

    let not_validated = build_report(&[value("result_status", "Résultat Non Validé")]).unwrap();
    let doc = Document::load_mem(&not_validated).unwrap();
    let page3 = *doc.get_pages().get(&3).unwrap();
    let page = doc.get_object(page3).unwrap().as_dict().unwrap();
    let content_id = match page.get(b"Contents").unwrap() {
        Object::Reference(id) => *id,
        _ => panic!("page content reference"),
    };
    let content = String::from_utf8_lossy(
        &doc.get_object(content_id)
            .unwrap()
            .as_stream()
            .unwrap()
            .get_plain_content()
            .unwrap(),
    )
    .into_owned();
    assert!(content.contains("197.75 282.13 m"));
}

#[test]
fn reports_a_clear_error_for_missing_image() {
    let error = build_report(&[value("image_primer", "/tmp/does-not-exist-sanger.png")])
        .expect_err("missing image must fail");
    assert!(error.contains("image introuvable"), "{error}");
}

#[test]
fn long_values_are_shrunk_to_fit_the_cell() {
    let long = "A".repeat(300);
    let built = build_report(&[value("patient_name", &long)]).unwrap();
    let doc = Document::load_mem(&built).unwrap();
    let page1 = *doc.get_pages().get(&1).unwrap();
    let page = doc.get_object(page1).unwrap().as_dict().unwrap();
    let content_id = match page.get(b"Contents").unwrap() {
        Object::Reference(id) => *id,
        _ => panic!("page content reference"),
    };
    let content = String::from_utf8_lossy(
        &doc.get_object(content_id)
            .unwrap()
            .as_stream()
            .unwrap()
            .get_plain_content()
            .unwrap(),
    )
    .into_owned();
    assert!(content.contains("/SangerSans 5.00 Tf"));
}
