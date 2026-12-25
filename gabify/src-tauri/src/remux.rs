//! Opus da WebM a Ogg senza ffmpeg: cambia solo il contenitore, i pacchetti audio restano identici.
//! L'Ogg accetta tag e copertina, il WebM no.

struct Packets<'a> {
    head: &'a [u8],
    audio: Vec<&'a [u8]>,
    /// campioni da scartare alla fine
    tail: u64,
}

fn number(d: &[u8]) -> u64 {
    d.iter().fold(0, |n, b| n << 8 | *b as u64)
}

/// Numero a lunghezza variabile di Matroska: (valore, byte usati). `None` nel valore = dimensione sconosciuta.
fn vint(d: &[u8], keep_mark: bool) -> Option<(Option<u64>, usize)> {
    let n = d.first()?.leading_zeros() as usize + 1;
    if n > 8 { return None; }
    let raw = number(d.get(..n)?);
    let mask = (1u64 << (7 * n)) - 1;
    let v = raw & mask;
    Some((if keep_mark { Some(raw) } else { (v != mask).then_some(v) }, n))
}

fn parse(d: &[u8]) -> Option<Packets<'_>> {
    let (mut at, mut head, mut audio, mut tail) = (0, None, Vec::new(), 0);
    while at < d.len() {
        let (id, n) = vint(&d[at..], true)?;
        at += n;
        let (size, n) = vint(&d[at..], false)?;
        at += n;
        // Segment, Tracks, TrackEntry, Cluster, BlockGroup: si entra e si prosegue
        if matches!(id?, 0x1853_8067 | 0x1654_AE6B | 0xAE | 0x1F43_B675 | 0xA0) { continue; }
        let end = at.checked_add(size? as usize)?;
        let body = d.get(at..end)?;
        match id? {
            0x63A2 => head = Some(body),
            // SimpleBlock e Block: numero della traccia, tempo (2 byte), opzioni
            0xA3 | 0xA1 => {
                let (_, n) = vint(body, false)?;
                if body.get(n + 2)? & 0x06 != 0 { return None; } // piu' pacchetti in un blocco: YouTube non lo fa
                audio.push(body.get(n + 3..).filter(|p| !p.is_empty())?);
                tail = 0;
            }
            0x75A2 if !body.is_empty() && body.len() <= 8 && body[0] < 0x80 => tail = (number(body) as u128 * 48_000 / 1_000_000_000) as u64,
            _ => {}
        }
        at = end;
    }
    let head = head.filter(|h| h.len() >= 19 && h.starts_with(b"OpusHead"))?;
    (!audio.is_empty()).then_some(Packets { head, audio, tail })
}

/// Durata di un pacchetto Opus in campioni a 48 kHz (RFC 6716, 3.1).
fn samples(p: &[u8]) -> Option<u64> {
    let c = p[0] >> 3;
    let one = match c {
        0..=11 => [480, 960, 1920, 2880][c as usize % 4],
        12..=15 => [480, 960][c as usize % 2],
        _ => [120, 240, 480, 960][c as usize % 4],
    };
    let n = match p[0] & 3 { 0 => 1, 1 | 2 => 2, _ => (*p.get(1)? & 63) as u64 };
    (n > 0 && one * n <= 5760).then_some(one * n)
}

const CRC: [u32; 256] = {
    let mut t = [0; 256];
    let mut i = 0;
    while i < 256 {
        let (mut r, mut k) = ((i as u32) << 24, 0);
        while k < 8 { r = if r >> 31 == 1 { r << 1 ^ 0x04C1_1DB7 } else { r << 1 }; k += 1; }
        t[i] = r;
        i += 1;
    }
    t
};

struct Ogg {
    out: Vec<u8>,
    page: u32,
    sizes: Vec<u8>,
    body: Vec<u8>,
}

impl Ogg {
    fn fits(&self, p: &[u8]) -> bool { self.sizes.len() + p.len() / 255 < 255 }
    fn add(&mut self, p: &[u8]) {
        self.sizes.extend(std::iter::repeat_n(255, p.len() / 255));
        self.sizes.push((p.len() % 255) as u8);
        self.body.extend_from_slice(p);
    }
    fn flush(&mut self, kind: u8, time: u64) {
        let at = self.out.len();
        self.out.extend_from_slice(b"OggS\0");
        self.out.push(kind);
        self.out.extend_from_slice(&time.to_le_bytes());
        self.out.extend_from_slice(b"Bibu"); // numero del flusso: ce n'e' uno solo
        self.out.extend_from_slice(&self.page.to_le_bytes());
        self.out.extend_from_slice(&[0; 4]);
        self.out.push(self.sizes.len() as u8);
        self.out.append(&mut self.sizes);
        self.out.append(&mut self.body);
        let crc = self.out[at..].iter().fold(0u32, |c, b| c << 8 ^ CRC[(c >> 24) as usize ^ *b as usize]);
        self.out[at + 22..at + 26].copy_from_slice(&crc.to_le_bytes());
        self.page += 1;
    }
}

/// `None` se il file non e' come lo manda YouTube: meglio rinunciare che scriverne uno rotto.
pub fn opus(webm: &[u8]) -> Option<Vec<u8>> {
    let p = parse(webm)?;
    let mut o = Ogg { out: Vec::with_capacity(webm.len() + webm.len() / 50), page: 0, sizes: vec![], body: vec![] };
    o.add(p.head);
    o.flush(2, 0);
    o.add(b"OpusTags\x05\0\0\0Bibus\0\0\0\0");
    o.flush(0, 0);
    let (mut time, mut start) = (0u64, 0u64);
    for a in &p.audio {
        if a.len() / 255 >= 255 { return None; }
        // circa un secondo per pagina, cosi' si salta avanti in fretta
        if !o.sizes.is_empty() && (!o.fits(a) || time - start >= 48_000) { o.flush(0, time); start = time; }
        o.add(a);
        time += samples(a)?;
    }
    o.flush(4, time.saturating_sub(p.tail));
    Some(o.out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    /// Stessi campioni di ffmpeg, uno per uno.
    #[test]
    fn come_ffmpeg() {
        let d = std::env::temp_dir().join(format!("bibus-remux-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let run = |a: &[&str]| Command::new("ffmpeg").current_dir(&d).args(["-y", "-loglevel", "error"]).args(a).output();
        let Ok(r) = run(&["-f", "lavfi", "-i", "anoisesrc=d=7.3:a=0.4", "-ac", "2", "-c:a", "libopus", "-b:a", "160k", "a.webm"]) else { return };
        assert!(r.status.success());
        std::fs::write(d.join("nostro.opus"), opus(&std::fs::read(d.join("a.webm")).unwrap()).unwrap()).unwrap();
        for (i, o) in [("a.webm", "a.wav"), ("nostro.opus", "b.wav")] {
            let r = run(&["-i", i, "-bitexact", o]).unwrap();
            assert!(r.status.success() && r.stderr.is_empty(), "{}", String::from_utf8_lossy(&r.stderr));
        }
        let (a, b) = (std::fs::read(d.join("a.wav")).unwrap(), std::fs::read(d.join("b.wav")).unwrap());
        assert!(a.len() > 1_000_000 && a == b, "{} {}", a.len(), b.len());
        // un file tagliato o di altro tipo si rifiuta
        let w = std::fs::read(d.join("a.webm")).unwrap();
        assert!(opus(&w[..w.len() / 2]).is_none() && opus(&a).is_none() && opus(b"").is_none());
        let _ = std::fs::remove_dir_all(d);
    }
}
