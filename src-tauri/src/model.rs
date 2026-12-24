//! Report data shared by the Sanger PDF template and the interface.

/// One editable value coming from the template.
#[derive(serde::Serialize, serde::Deserialize, Debug, Clone)]
pub struct Field {
    /// Stable identifier used by the UI and the PDF writer.
    pub id: String,
    /// Group shown as a section in the interface.
    pub group: String,
    /// Label shown next to the input.
    pub label: String,
    /// Current value (empty for a fresh template).
    pub value: String,
    /// `text`, `date`, `image` or `choice`.
    pub kind: String,
    /// Whether this value is written into the generated report.
    pub used_in_report: bool,
    /// Allowed values for `choice` fields.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<String>,
}

impl Field {
    pub fn text(id: &str, group: &str, label: &str) -> Self {
        Self::new(id, group, label, "text", true)
    }

    pub fn date(id: &str, group: &str, label: &str) -> Self {
        Self::new(id, group, label, "date", true)
    }

    pub fn image(id: &str, group: &str, label: &str) -> Self {
        Self::new(id, group, label, "image", true)
    }

    pub fn choice(id: &str, group: &str, label: &str, options: &[&str]) -> Self {
        let mut field = Self::new(id, group, label, "choice", true);
        field.options = options.iter().map(|value| value.to_string()).collect();
        field
    }

    fn new(id: &str, group: &str, label: &str, kind: &str, used: bool) -> Self {
        Self {
            id: id.to_string(),
            group: group.to_string(),
            label: label.to_string(),
            value: String::new(),
            kind: kind.to_string(),
            used_in_report: used,
            options: Vec::new(),
        }
    }
}

/// Value sent by the interface when generating the report.
#[derive(serde::Deserialize, serde::Serialize, Debug, Clone)]
pub struct FieldValue {
    pub id: String,
    pub value: String,
}

/// Normalises the date formats found in the reports to `YYYY-MM-DD`.
///
/// Accepts `2026-07-01`, `23-06-1998` / `15/10/2026` (day-first, French
/// convention), `2026/07/01` and `YYYYMMDD`. Anything else is returned
/// unchanged so the interface can still show what was typed.
pub fn iso_date(value: &str) -> String {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let digits: Vec<&str> = trimmed
        .split(|char: char| !char.is_ascii_digit())
        .filter(|part| !part.is_empty())
        .collect();
    if digits.len() == 1 && digits[0].len() == 8 {
        let compact = digits[0];
        return format!(
            "{}-{}-{}",
            &compact[0..4],
            &compact[4..6],
            &compact[6..8]
        );
    }
    if digits.len() != 3 {
        return trimmed.to_string();
    }
    let (a, b, c) = (
        digits[0].parse::<u32>().ok(),
        digits[1].parse::<u32>().ok(),
        digits[2].parse::<u32>().ok(),
    );
    let (Some(a), Some(b), Some(c)) = (a, b, c) else {
        return trimmed.to_string();
    };
    let (year, month, day) = if digits[0].len() == 4 {
        (a, b, c)
    } else if a > 12 {
        // DD-MM-YYYY (day-first, French convention)
        (c, b, a)
    } else if b > 12 {
        // MM-DD-YYYY
        (c, a, b)
    } else {
        // Ambiguous; the reports are day-first.
        (c, b, a)
    };
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) || !(1900..=2200).contains(&year) {
        return trimmed.to_string();
    }
    format!("{year:04}-{month:02}-{day:02}")
}

/// `2026-07-01` -> `01-07-2026`: the day-first format printed on the reports.
pub fn dash_date(value: &str) -> String {
    let iso = iso_date(value);
    let parts: Vec<&str> = iso.split('-').collect();
    if parts.len() == 3 && parts[0].len() == 4 {
        format!("{}-{}-{}", parts[2], parts[1], parts[0])
    } else {
        value.trim().to_string()
    }
}

/// `01-07-2026` -> `2026-07-01`: needed by `<input type="date">`.
pub fn iso_from_dash(value: &str) -> String {
    iso_date(value)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_are_normalised_to_iso() {
        assert_eq!(iso_date("2026-07-01"), "2026-07-01");
        assert_eq!(iso_date("23-06-1998"), "1998-06-23");
        assert_eq!(iso_date("15/10/2026"), "2026-10-15");
        assert_eq!(iso_date("2026/07/01"), "2026-07-01");
        assert_eq!(iso_date("20260701"), "2026-07-01");
        assert_eq!(iso_date("07-25-2026"), "2026-07-25");
        assert_eq!(iso_date(""), "");
        assert_eq!(iso_date("NC"), "NC");
    }

    #[test]
    fn dash_dates_round_trip() {
        assert_eq!(dash_date("2026-07-01"), "01-07-2026");
        assert_eq!(dash_date("23-06-1998"), "23-06-1998");
        assert_eq!(dash_date("15/10/2026"), "15-10-2026");
        assert_eq!(iso_from_dash("01-07-2026"), "2026-07-01");
        assert_eq!(iso_from_dash("23-06-1998"), "1998-06-23");
        assert_eq!(dash_date("NC"), "NC");
    }
}
