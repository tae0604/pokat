use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use std::time::UNIX_EPOCH;

const SKIP_DIRS: &[&str] = &[
    "node_modules", ".git", "dist", "dist-electron", ".next", "target", "__pycache__",
];
const MAX_READ_BYTES: u64 = 2 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub name: String,
    pub path: String,
    pub is_directory: bool,
    pub size: u64,
    pub modified_at: f64,
}

pub fn list_directory(dir_path: &str) -> Result<Vec<FileEntry>, String> {
    let entries = fs::read_dir(dir_path).map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let full = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if let Ok(meta) = entry.metadata() {
            let is_dir = meta.is_dir();
            let modified = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs_f64() * 1000.0)
                .unwrap_or(0.0);
            out.push(FileEntry {
                name,
                path: full.to_string_lossy().to_string(),
                is_directory: is_dir,
                size: if is_dir { 0 } else { meta.len() },
                modified_at: modified,
            });
        }
    }
    out.sort_by(|a, b| match (a.is_directory, b.is_directory) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
    });
    Ok(out)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileReadResult {
    pub content: String,
    pub total_lines: usize,
    pub truncated: bool,
}

pub fn read_text_file(
    file_path: &str,
    start_line: Option<usize>,
    end_line: Option<usize>,
) -> Result<FileReadResult, String> {
    let meta = fs::metadata(file_path).map_err(|e| e.to_string())?;
    if meta.is_dir() {
        return Err("디렉터리는 읽을 수 없습니다. list_files를 사용하세요.".to_string());
    }
    if meta.len() > MAX_READ_BYTES {
        return Err(format!("파일이 너무 큽니다 ({}KB). 최대 2MB까지 읽을 수 있습니다.", meta.len() / 1024));
    }
    let bytes = fs::read(file_path).map_err(|e| e.to_string())?;
    let sample_len = bytes.len().min(4096);
    if bytes[..sample_len].contains(&0) {
        return Err("바이너리 파일은 텍스트로 읽을 수 없습니다.".to_string());
    }
    let text = String::from_utf8_lossy(&bytes);
    let lines: Vec<&str> = text.lines().collect();
    let total = lines.len();
    let s = start_line.unwrap_or(1).max(1);
    let e = end_line.unwrap_or(s + 499).max(s).min(total.max(1));
    let slice = if total == 0 {
        String::new()
    } else {
        lines[(s - 1).min(total)..e.min(total)].join("\n")
    };
    let truncated = s > 1 || e < total;
    Ok(FileReadResult {
        content: slice,
        total_lines: total,
        truncated,
    })
}

pub fn build_unified_diff(old_text: &str, new_text: &str, file_label: &str) -> (String, usize, usize) {
    let a: Vec<&str> = if old_text.is_empty() {
        vec![]
    } else {
        old_text.lines().collect()
    };
    let b: Vec<&str> = if new_text.is_empty() {
        vec![]
    } else {
        new_text.lines().collect()
    };

    let mut prefix = 0usize;
    while prefix < a.len() && prefix < b.len() && a[prefix] == b[prefix] {
        prefix += 1;
    }

    let mut suffix = 0usize;
    while suffix < a.len() - prefix
        && suffix < b.len() - prefix
        && a[a.len() - 1 - suffix] == b[b.len() - 1 - suffix]
    {
        suffix += 1;
    }

    let a_mid = &a[prefix..a.len() - suffix];
    let b_mid = &b[prefix..b.len() - suffix];

    if a_mid.is_empty() && b_mid.is_empty() {
        return (
            format!("--- a/{file_label}\n+++ b/{file_label}\n(변경 없음)"),
            0,
            0,
        );
    }

    let header = format!(
        "--- a/{file_label}\n+++ b/{file_label}\n@@ -{},{} +{},{} @@",
        prefix + 1,
        a_mid.len(),
        prefix + 1,
        b_mid.len()
    );
    let mut body = Vec::new();
    let ctx_start = prefix.saturating_sub(2);
    for line in &a[ctx_start..prefix] {
        body.push(format!(" {line}"));
    }

    let mut added = 0usize;
    let mut removed = 0usize;

    if a_mid.len() * b_mid.len() <= 250_000 {
        let m = a_mid.len();
        let n = b_mid.len();
        let mut dp = vec![vec![0usize; n + 1]; m + 1];
        for i in (0..m).rev() {
            for j in (0..n).rev() {
                dp[i][j] = if a_mid[i] == b_mid[j] {
                    dp[i + 1][j + 1] + 1
                } else {
                    dp[i + 1][j].max(dp[i][j + 1])
                };
            }
        }
        let (mut i, mut j) = (0usize, 0usize);
        while i < m && j < n {
            if a_mid[i] == b_mid[j] {
                body.push(format!(" {}", a_mid[i]));
                i += 1;
                j += 1;
            } else if dp[i + 1][j] >= dp[i][j + 1] {
                body.push(format!("-{}", a_mid[i]));
                removed += 1;
                i += 1;
            } else {
                body.push(format!("+{}", b_mid[j]));
                added += 1;
                j += 1;
            }
        }
        while i < m {
            body.push(format!("-{}", a_mid[i]));
            removed += 1;
            i += 1;
        }
        while j < n {
            body.push(format!("+{}", b_mid[j]));
            added += 1;
            j += 1;
        }
    } else {
        for line in a_mid.iter().take(200) {
            body.push(format!("-{line}"));
            removed += 1;
        }
        for line in b_mid.iter().take(200) {
            body.push(format!("+{line}"));
            added += 1;
        }
    }

    let ctx_end = (a.len() - suffix + 2).min(a.len());
    for line in &a[a.len() - suffix..ctx_end] {
        body.push(format!(" {line}"));
    }

    let total_body = body.len();
    body.truncate(240);
    if total_body > 240 {
        body.push(format!("... ({}줄 생략)", total_body - 240));
    }
    (format!("{header}\n{}", body.join("\n")), added, removed)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileWriteResult {
    pub path: String,
    pub created: bool,
    pub diff: String,
    pub added_lines: usize,
    pub removed_lines: usize,
}

pub fn write_text_file(file_path: &str, content: &str) -> Result<FileWriteResult, String> {
    let p = Path::new(file_path);
    let existed = p.exists();
    let old = if existed {
        fs::read_to_string(p).unwrap_or_default()
    } else {
        String::new()
    };
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(p, content).map_err(|e| e.to_string())?;
    let label = p
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| file_path.to_string());
    let (diff, added_lines, removed_lines) = build_unified_diff(&old, content, &label);
    Ok(FileWriteResult {
        path: file_path.to_string(),
        created: !existed,
        diff,
        added_lines,
        removed_lines,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchMatch {
    pub path: String,
    pub line: Option<usize>,
    pub preview: String,
}

fn is_text_ext(name: &str) -> bool {
    let lower = name.to_lowercase();
    [
        ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json", ".md", ".txt", ".py", ".rs",
        ".css", ".html", ".ps1", ".bat", ".yml", ".yaml", ".toml", ".csv", ".svg",
    ]
    .iter()
    .any(|ext| lower.ends_with(ext))
}

fn walk_search(dir: &Path, query: &str, depth: usize, max: usize, out: &mut Vec<SearchMatch>) {
    if out.len() >= max || depth > 5 {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        if out.len() >= max {
            return;
        }
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if meta.is_dir() {
            if SKIP_DIRS.contains(&name.as_str()) {
                continue;
            }
            if name.to_lowercase().contains(query) {
                out.push(SearchMatch {
                    path: path.to_string_lossy().to_string(),
                    line: None,
                    preview: format!("[폴더] {name}"),
                });
            }
            walk_search(&path, query, depth + 1, max, out);
        } else {
            if name.to_lowercase().contains(query) {
                out.push(SearchMatch {
                    path: path.to_string_lossy().to_string(),
                    line: None,
                    preview: format!("[파일] {name}"),
                });
                if out.len() >= max {
                    return;
                }
            }
            if meta.len() <= 256 * 1024 && is_text_ext(&name) {
                if let Ok(text) = fs::read_to_string(&path) {
                    for (idx, line) in text.lines().enumerate() {
                        if line.to_lowercase().contains(query) {
                            out.push(SearchMatch {
                                path: path.to_string_lossy().to_string(),
                                line: Some(idx + 1),
                                preview: line.trim().chars().take(140).collect(),
                            });
                            break;
                        }
                    }
                }
            }
        }
    }
}

pub fn search_files(root_dir: &str, query: &str) -> Vec<SearchMatch> {
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return vec![];
    }
    let mut out = Vec::new();
    walk_search(Path::new(root_dir), &q, 0, 60, &mut out);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unified_diff_counts_changes() {
        let (diff, added, removed) = build_unified_diff("a\nb\nc", "a\nB\nc\nd", "test.txt");
        assert_eq!(added, 2);
        assert_eq!(removed, 1);
        assert!(diff.contains("-b"));
        assert!(diff.contains("+B"));
        assert!(diff.contains("+d"));
    }
}
