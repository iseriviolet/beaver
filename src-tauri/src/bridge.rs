use super::{Document, Library, Result, device_secret, read_docs};
use base64::{Engine, engine::general_purpose::STANDARD as B64};
use flate2::{Compression, read::GzDecoder, write::GzEncoder};
use reqwest::{Client, StatusCode, Url, header::LOCATION, redirect::Policy};
use ring::{
    aead, hmac,
    rand::{SecureRandom, SystemRandom},
};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::{Value, json};
use std::{
    collections::HashSet,
    io::{Read, Write},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::State;
use zeroize::Zeroizing;

const MAX: usize = 2 * 1024 * 1024;
const MAX_PLAIN: usize = 16 * 1024 * 1024;
const AUTH: &str = "auth";
const BAD: &str = "pairing";
const DECRYPT: &str = "decrypt";

fn random<const N: usize>() -> Result<[u8; N]> {
    let mut data = [0; N];
    SystemRandom::new().fill(&mut data).map_err(|_| "vault")?;
    Ok(data)
}
fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write;
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        write!(&mut out, "{b:02x}").expect("write to string");
    }
    out
}
fn lower_hex(s: &str, n: usize) -> bool {
    s.len() == n
        && s.bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}
fn endpoint(s: &str) -> bool {
    s.strip_prefix("https://script.google.com/macros/s/")
        .and_then(|s| s.strip_suffix("/exec"))
        .is_some_and(|id| {
            (20..=256).contains(&id.len())
                && id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
        })
}
fn content_url(s: &str) -> Result<Url> {
    let url = Url::parse(s).map_err(|_| "deploy")?;
    if url.scheme() != "https"
        || url.host_str() != Some("script.googleusercontent.com")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || !url.path().starts_with("/macros/")
        || url.fragment().is_some()
    {
        return Err("deploy");
    }
    Ok(url)
}

#[derive(Clone)]
struct Connection {
    url: Zeroizing<String>,
    pairing: Zeroizing<String>,
}

impl Connection {
    fn new(url: String, pairing: String) -> Result<Self> {
        let this = Self {
            url: Zeroizing::new(url),
            pairing: Zeroizing::new(pairing),
        };
        if !endpoint(&this.url) || !lower_hex(&this.pairing, 64) {
            return Err(BAD);
        }
        Ok(this)
    }
    // Two domain-separated HMAC outputs from a random 256-bit pairing code.
    // Only the signing key is entered into Apps Script. Keep backups private
    // even from a script editor who can read the script's signing property.
    fn derive(&self, purpose: &[u8]) -> hmac::Tag {
        hmac::sign(
            &hmac::Key::new(hmac::HMAC_SHA256, self.pairing.as_bytes()),
            purpose,
        )
    }
    fn signing(&self) -> String {
        hex(self.derive(b"beaver.v1.signing").as_ref())
    }
    fn mac_key(&self) -> hmac::Key {
        let signing = Zeroizing::new(self.signing());
        hmac::Key::new(hmac::HMAC_SHA256, signing.as_bytes())
    }
    fn encryption(&self) -> Result<aead::LessSafeKey> {
        let key = self.derive(b"beaver.v1.backup");
        let key = aead::UnboundKey::new(&aead::AES_256_GCM, key.as_ref()).map_err(|_| DECRYPT)?;
        Ok(aead::LessSafeKey::new(key))
    }
    fn seal(&self, id: &str, data: &Value) -> Result<String> {
        let raw = Zeroizing::new(serde_json::to_vec(data).map_err(|_| "invalid")?);
        if raw.len() > MAX_PLAIN {
            return Err("large");
        }
        let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
        encoder.write_all(&raw).map_err(|_| "invalid")?;
        let compressed = Zeroizing::new(encoder.finish().map_err(|_| "invalid")?);
        // Use gzip whenever it shrinks the payload; gzip magic (1f 8b) never collides with JSON ('{').
        let mut bytes = if compressed.len() < raw.len() {
            compressed
        } else {
            raw
        };
        if bytes.len() > MAX {
            return Err("large");
        }
        let nonce = random::<12>()?;
        self.encryption()?
            .seal_in_place_append_tag(
                aead::Nonce::assume_unique_for_key(nonce),
                aead::Aad::from(id.as_bytes()),
                &mut *bytes,
            )
            .map_err(|_| DECRYPT)?;
        Ok(B64.encode([&nonce[..], &bytes].concat()))
    }
    fn open(&self, id: &str, blob: &str) -> Result<Value> {
        let mut bytes = Zeroizing::new(B64.decode(blob).map_err(|_| DECRYPT)?);
        if !(28..=MAX + 28).contains(&bytes.len()) {
            return Err(DECRYPT);
        }
        let nonce = aead::Nonce::try_assume_unique_for_key(&bytes[..12]).map_err(|_| DECRYPT)?;
        let plain = self
            .encryption()?
            .open_in_place(nonce, aead::Aad::from(id.as_bytes()), &mut bytes[12..])
            .map_err(|_| DECRYPT)?;
        let parsed: Value = if plain.starts_with(&[0x1f, 0x8b]) {
            let mut inflated = Zeroizing::new(Vec::new());
            GzDecoder::new(&*plain)
                .take((MAX_PLAIN + 1) as u64)
                .read_to_end(&mut inflated)
                .map_err(|_| "invalid")?;
            if inflated.len() > MAX_PLAIN {
                return Err("invalid");
            }
            serde_json::from_slice(&inflated).map_err(|_| "invalid")?
        } else {
            serde_json::from_slice(plain).map_err(|_| "invalid")?
        };
        Ok(parsed)
    }
    fn request(&self, rid: &str, ts: u64, op: &str, id: &str, blob: &str) -> Envelope {
        let body = json!({"v":1,"op":op,"ts":ts,"rid":rid,"id":id,"blob":blob}).to_string();
        let mac = B64.encode(
            hmac::sign(
                &self.mac_key(),
                format!("beaver.v1.request\n{body}").as_bytes(),
            )
            .as_ref(),
        );
        Envelope { body, mac }
    }
    fn verify<T: DeserializeOwned>(&self, rid: &str, raw: &[u8]) -> Result<T> {
        let env: Envelope = serde_json::from_slice(raw).map_err(|_| AUTH)?;
        let tag = B64.decode(env.mac).map_err(|_| AUTH)?;
        hmac::verify(
            &self.mac_key(),
            format!("beaver.v1.reply\n{}", env.body).as_bytes(),
            &tag,
        )
        .map_err(|_| AUTH)?;
        let reply: Reply = serde_json::from_str(&env.body).map_err(|_| AUTH)?;
        if reply.rid != rid || reply.v != 1 {
            return Err(AUTH);
        }
        if let Some(code) = reply.error {
            return Err(match code.as_str() {
                "auth" => AUTH,
                "busy" => "busy",
                "folder" => "folder",
                "missing" => "missing",
                "budget" => "budget",
                "changed" => "changed",
                _ => "drive",
            });
        }
        serde_json::from_value(reply.data).map_err(|_| "drive")
    }
    async fn send<T: DeserializeOwned>(&self, op: &str, id: &str, blob: &str) -> Result<T> {
        let rid = hex(&random::<16>()?);
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| AUTH)?
            .as_millis() as u64;
        let message = self.request(&rid, ts, op, id, blob);
        let client = Client::builder()
            .https_only(true)
            .redirect(Policy::none())
            .referer(false)
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(45))
            .build()
            .map_err(|_| "network")?;
        let mut response = client
            .post(self.url.as_str())
            .json(&message)
            .send()
            .await
            .map_err(|_| "network")?;
        // ContentService returns a one-time HTTPS redirect. A GET is the only
        // follow-up allowed. Never forward the POST, even to another Google app.
        if matches!(response.status(), StatusCode::FOUND | StatusCode::SEE_OTHER) {
            let location = response
                .headers()
                .get(LOCATION)
                .and_then(|v| v.to_str().ok())
                .ok_or("deploy")?;
            response = client
                .get(content_url(location)?)
                .send()
                .await
                .map_err(|_| "network")?;
        }
        if !response.status().is_success() {
            return Err("deploy");
        }
        let mut raw = Vec::new();
        let limit = if op == "get" { 2_800_000 } else { 64 * 1024 };
        while let Some(chunk) = response.chunk().await.map_err(|_| "network")? {
            if raw.len() + chunk.len() > limit {
                return Err("large");
            }
            raw.extend_from_slice(&chunk);
        }
        if raw.first() != Some(&b'{') {
            return Err("deploy");
        }
        self.verify(&rid, &raw)
    }
}
#[derive(Serialize, Deserialize)]
struct Envelope {
    body: String,
    mac: String,
}
#[derive(Deserialize)]
struct Reply {
    v: u8,
    rid: String,
    data: Value,
    error: Option<String>,
}
#[derive(Serialize, Deserialize)]
pub struct Version {
    id: String,
    created: String,
    bytes: u64,
}
#[derive(Serialize, Deserialize)]
pub struct Inventory {
    versions: Vec<Version>,
    bytes: u64,
    count: u64,
}
#[derive(Deserialize)]
struct Download {
    id: String,
    blob: String,
}
#[derive(Serialize)]
pub struct Pair {
    pairing: String,
    signing: String,
}
#[tauri::command]
pub fn bridge_generate() -> Result<Pair> {
    let secret = Zeroizing::new(random::<32>()?);
    let pairing = hex(secret.as_ref());
    let key = hmac::Key::new(hmac::HMAC_SHA256, pairing.as_bytes());
    let signing = hex(hmac::sign(&key, b"beaver.v1.signing").as_ref());
    Ok(Pair { pairing, signing })
}

const SERVICE: &str = "drive-bridge-v1";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Snapshot {
    v: u8,
    documents: Vec<Document>,
}

fn validate_docs(docs: &[Document]) -> Result<()> {
    let mut seen = HashSet::new();
    if docs.is_empty() || docs.len() > 10000 {
        return Err("invalid");
    }
    for doc in docs {
        if doc.id.len() != 36
            || !doc.id.bytes().enumerate().all(|(n, b)| {
                if matches!(n, 8 | 13 | 18 | 23) {
                    b == b'-'
                } else {
                    b.is_ascii_hexdigit() && !b.is_ascii_uppercase()
                }
            })
            || !seen.insert(&doc.id)
        {
            return Err("invalid");
        }
    }
    Ok(())
}
fn connected(lib: &Library) -> Result<Connection> {
    let raw = Zeroizing::new(device_secret(lib, SERVICE, None)?.ok_or("unpaired")?);
    let (url, code): (String, String) = serde_json::from_str(raw.as_str()).map_err(|_| "vault")?;
    Connection::new(url, code)
}
#[tauri::command]
pub(super) fn bridge_status(lib: State<'_, Library>) -> Result<bool> {
    Ok(device_secret(&lib, SERVICE, None)?.is_some())
}
#[tauri::command]
pub(super) async fn bridge_pair(
    lib: State<'_, Library>,
    url: String,
    pairing: String,
) -> Result<Inventory> {
    let c = Connection::new(url, pairing)?;
    let inv: Inventory = c.send("list", "", "").await?;
    let stored =
        serde_json::to_string(&(c.url.as_str(), c.pairing.as_str())).map_err(|_| "vault")?;
    device_secret(&lib, SERVICE, Some(stored))?;
    Ok(inv)
}
#[tauri::command]
pub(super) fn bridge_disconnect(lib: State<'_, Library>) -> Result<()> {
    device_secret(&lib, SERVICE, Some(String::new()))?;
    Ok(())
}
#[tauri::command]
pub(super) async fn bridge_list(lib: State<'_, Library>) -> Result<Inventory> {
    connected(&lib)?.send("list", "", "").await
}
#[tauri::command]
pub(super) async fn bridge_upload(lib: State<'_, Library>) -> Result<Version> {
    let c = connected(&lib)?;
    let id = hex(&random::<16>()?);
    // Take a consistent snapshot of saved documents only. Never export device secrets.
    let docs = super::list(lib)?;
    if docs.is_empty() {
        return Err("empty");
    }
    validate_docs(&docs)?;
    let blob = c.seal(&id, &json!({"v":1,"documents":docs}))?;
    let stored: Version = c.send("put", &id, &blob).await?;
    if stored.id != id || stored.bytes != blob.len() as u64 {
        return Err("drive");
    }
    Ok(stored)
}
fn unpack(c: &Connection, id: &str, blob: &str) -> Result<Vec<Document>> {
    let snapshot: Snapshot = serde_json::from_value(c.open(id, blob)?).map_err(|_| "invalid")?;
    if snapshot.v != 1 {
        return Err("invalid");
    }
    validate_docs(&snapshot.documents)?;
    Ok(snapshot.documents)
}
#[tauri::command]
pub(super) async fn bridge_download(lib: State<'_, Library>, id: String) -> Result<Vec<Document>> {
    if !lower_hex(&id, 32) {
        return Err("invalid");
    }
    let c = connected(&lib)?;
    let file: Download = c.send("get", &id, "").await?;
    if file.id != id {
        return Err(AUTH);
    }
    unpack(&c, &id, &file.blob)
}

// The reviewer has already assigned fresh IDs to conflicting versions. Refuse to
// replace any existing path, including one created between review and import.
// Persist each file independently so an interrupted import can be reviewed again.
fn import(lib: &Library, documents: Vec<Document>) -> Result<Vec<Document>> {
    validate_docs(&documents)?;
    let mut db = lib.db.lock().map_err(|_| "busy")?;
    for doc in &documents {
        let file = super::path(lib, &doc.id)?;
        if file.try_exists().map_err(|_| "storage")? {
            return Err("changed");
        }
    }
    for doc in documents {
        let file = super::path(lib, &doc.id)?;
        let mut temp = tempfile::NamedTempFile::new_in(&lib.dir).map_err(|_| "storage")?;
        temp.write_all(doc.md.as_bytes())
            .and_then(|_| temp.as_file().sync_all())
            .map_err(|_| "storage")?;
        let tx = db.transaction().map_err(|_| "storage")?;
        let state = serde_json::to_string(&doc.progress).map_err(|_| "invalid")?;
        tx.execute(
            "INSERT OR REPLACE INTO progress VALUES (?,?)",
            [doc.id, state],
        )
        .map_err(|_| "storage")?;
        temp.persist_noclobber(file).map_err(|_| "storage")?;
        tx.commit().map_err(|_| "storage")?;
    }
    read_docs(lib, &db)
}
#[tauri::command]
pub(super) async fn bridge_import(
    lib: State<'_, Library>,
    documents: Vec<Document>,
) -> Result<Vec<Document>> {
    import(&lib, documents)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::Write,
        process::{Command, Stdio},
    };

    const URL: &str = "https://script.google.com/macros/s/fixture_1234567890_only/exec";
    fn data() -> Value {
        json!({"v":1,"documents":[{"id":"14e191dd-89a3-4042-a4e2-4333a38d5b63","md":"# Pão","progress":{"bake":true}}]})
    }
    #[test]
    fn addresses_are_strict() {
        assert!(endpoint(URL));
        for url in [
            URL.replace("https:", "http:"),
            URL.replace("google.com", "google.com.example"),
            URL.replace("/exec", "/dev"),
            URL.replace("script.", "name@script."),
            format!("{URL}?q=other"),
            URL.replace("fixture", "../fixture"),
        ] {
            assert!(!endpoint(&url));
        }
        assert!(content_url("https://script.googleusercontent.com/macros/echo?one=two").is_ok());
        for url in [
            "https://accounts.google.com/",
            "http://script.googleusercontent.com/macros/x",
            "https://script.googleusercontent.com@other.example/macros/echo",
            "https://script.googleusercontent.com:8443/macros/echo",
        ] {
            assert!(content_url(url).is_err());
        }
    }
    #[test]
    fn wrong_pairing_modified_ciphertext_wrong_id_and_oversize_are_rejected() {
        let c = Connection::new(URL.into(), bridge_generate().unwrap().pairing).unwrap();
        let other = Connection::new(URL.into(), bridge_generate().unwrap().pairing).unwrap();
        let blob = c.seal("id", &data()).unwrap();
        assert_ne!(blob, c.seal("id", &data()).unwrap());
        assert!(other.open("id", &blob).is_err());
        assert!(c.open("other", &blob).is_err());
        let mut bytes = B64.decode(blob).unwrap();
        bytes[15] ^= 1;
        assert!(c.open("id", &B64.encode(bytes)).is_err());
        assert_eq!(
            c.seal("id", &json!("a".repeat(MAX_PLAIN + 1))),
            Err("large")
        );
        // Deterministic high-entropy ASCII cannot gzip below the 2 MiB wire limit.
        let mut state = 0x1234_5678_9abc_def0u64;
        let alpha = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
        let incompressible: String = (0..MAX * 2)
            .map(|_| {
                state ^= state << 13;
                state ^= state >> 7;
                state ^= state << 17;
                alpha[(state as usize) & 63] as char
            })
            .collect();
        assert_eq!(c.seal("id", &json!(incompressible)), Err("large"));
    }
    #[test]
    fn native_to_real_script_and_back_using_fake_drive() {
        let pair = bridge_generate().unwrap();
        let c = Connection::new(URL.into(), pair.pairing).unwrap();
        assert_eq!(c.signing(), pair.signing);
        let id = hex(&random::<16>().unwrap());
        let old = c.seal(&id, &data()).unwrap();
        assert_eq!(c.open(&id, &old).unwrap(), data());
        let real = data();
        let blob = c.seal(&id, &real).unwrap();
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_millis() as u64;
        let rids: [String; 3] = std::array::from_fn(|_| hex(&random::<16>().unwrap()));
        let req = json!({"key":pair.signing,"requests":[
            c.request(&rids[0],ts,"put",&id,&blob),
            c.request(&rids[1],ts,"list","",""),
            c.request(&rids[2],ts,"get",&id,"")
        ]});
        let mut task = Command::new("node")
            .arg(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/../tests/apps-script.mjs"
            ))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        task.stdin
            .take()
            .unwrap()
            .write_all(&serde_json::to_vec(&req).unwrap())
            .unwrap();
        let output = task.wait_with_output().unwrap();
        assert!(output.status.success());
        let replies: Vec<Value> = serde_json::from_slice(&output.stdout).unwrap();
        let raw = |i: usize| serde_json::to_vec(&replies[i]).unwrap();
        assert_eq!(c.verify::<Version>(&rids[0], &raw(0)).unwrap().id, id);
        assert_eq!(c.verify::<Inventory>(&rids[1], &raw(1)).unwrap().count, 1);
        let downloaded: Download = c.verify(&rids[2], &raw(2)).unwrap();
        assert_eq!(c.open(&downloaded.id, &downloaded.blob).unwrap(), real);

        assert!(c.verify::<Download>(&rids[1], &raw(2)).is_err());
        let mut tampered = replies[2].clone();
        tampered["body"] = json!("{}");
        assert!(
            c.verify::<Value>(&rids[2], &serde_json::to_vec(&tampered).unwrap())
                .is_err()
        );
    }
    #[test]
    fn import_preserves_markdown_and_progress_and_refuses_overwrites() {
        let folder = tempfile::tempdir().unwrap();
        let db = rusqlite::Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE progress(id TEXT PRIMARY KEY,state TEXT NOT NULL)")
            .unwrap();
        let lib = Library {
            dir: folder.path().to_owned(),
            db: std::sync::Mutex::new(db),
            #[cfg(not(windows))]
            keys: crate::vault::FileVault::open(&folder.path().join("keys")).unwrap(),
        };
        let docs: Vec<Document> = serde_json::from_value(data()["documents"].clone()).unwrap();
        assert_eq!(import(&lib, docs.clone()).unwrap(), docs);
        let mut changed = docs.clone();
        changed[0].md = "Changed".into();
        assert_eq!(import(&lib, changed).unwrap_err(), "changed");
        assert_eq!(read_docs(&lib, &lib.db.lock().unwrap()).unwrap(), docs);
        let mut bad = docs.clone();
        bad[0].id = "../bad".into();
        assert_eq!(import(&lib, bad).unwrap_err(), "invalid");
        assert_eq!(
            validate_docs(&[docs[0].clone(), docs[0].clone()]),
            Err("invalid")
        );
    }
    #[test]
    fn compressed_documents_round_trip_and_foreign_payloads_are_rejected() {
        let c = Connection::new(URL.into(), bridge_generate().unwrap().pairing).unwrap();
        let mut payload = data();
        payload["documents"][0]["md"] = json!("x".repeat(MAX + 1024));
        let blob = c.seal("backup", &payload).unwrap();
        assert_eq!(unpack(&c, "backup", &blob).unwrap()[0].md.len(), MAX + 1024);
        let foreign = c.seal("backup", &json!({"study":{},"vault":{}})).unwrap();
        assert!(unpack(&c, "backup", &foreign).is_err());
    }
}
