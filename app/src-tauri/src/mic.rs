//! Microphone capture lives in Sunday.app because the app owns the macOS microphone permission
//! (NSMicrophoneUsageDescription). Audio is resampled to 16 kHz mono int16 and streamed to the
//! local core over ws://127.0.0.1:8765/v1/audio with the token in the Authorization header.
//! Core does VAD, wake word, STT and voice ID. Nothing is recorded to disk.
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use std::sync::mpsc;
use std::thread;
use std::time::Duration;
use tungstenite::client::IntoClientRequest;
use tungstenite::Message;

const OUT_SR: f64 = 16000.0;

fn token() -> Option<String> {
    let p = dirs::home_dir()?.join("Library/Application Support/Sunday/token");
    std::fs::read_to_string(p).ok().map(|s| s.trim().to_string())
}

/// Linear resampler + downmix, keeping fractional position across callbacks.
struct Resampler {
    ratio: f64, // in_sr / out_sr
    pos: f64,
    prev: f32,
}

impl Resampler {
    fn push(&mut self, mono: &[f32], out: &mut Vec<i16>) {
        let n = mono.len() as f64;
        while self.pos < n {
            let i = self.pos.floor() as isize;
            let frac = (self.pos - i as f64) as f32;
            let a = if i < 0 { self.prev } else { mono[i as usize] };
            let b = if ((i + 1) as usize) < mono.len() { mono[(i + 1) as usize] } else { a };
            let v = (a + (b - a) * frac).clamp(-1.0, 1.0);
            out.push((v * 32767.0) as i16);
            self.pos += self.ratio;
        }
        self.pos -= n;
        if let Some(l) = mono.last() {
            self.prev = *l;
        }
    }
}

pub fn start() {
    thread::Builder::new()
        .name("sunday-mic".into())
        .spawn(|| loop {
            if let Err(e) = run_once() {
                eprintln!("mic: {e}");
            }
            thread::sleep(Duration::from_secs(2)); // core restarting or mic busy: retry
        })
        .ok();
}

fn run_once() -> Result<(), String> {
    let tok = token().ok_or("no token")?;
    let mut req = "ws://127.0.0.1:8765/v1/audio".into_client_request().map_err(|e| e.to_string())?;
    req.headers_mut()
        .insert("Authorization", format!("Bearer {tok}").parse().map_err(|_| "hdr")?);
    let (mut ws, _) = tungstenite::connect(req).map_err(|e| format!("connect: {e}"))?;

    let host = cpal::default_host();
    let dev = host.default_input_device().ok_or("no input device")?;
    let cfg = dev.default_input_config().map_err(|e| e.to_string())?;
    let in_sr = cfg.sample_rate().0 as f64;
    let ch = cfg.channels() as usize;
    let (tx, rx) = mpsc::sync_channel::<Vec<i16>>(64);
    let mut rs = Resampler { ratio: in_sr / OUT_SR, pos: 0.0, prev: 0.0 };
    let err_fn = |e| eprintln!("mic stream error: {e}");
    let mut buf: Vec<i16> = Vec::with_capacity(2048);
    let mut emit = move |mono: Vec<f32>| {
        rs.push(&mono, &mut buf);
        if buf.len() >= 480 {
            let _ = tx.try_send(std::mem::take(&mut buf)); // drop if core is slow; never block the audio thread
        }
    };
    let stream = match cfg.sample_format() {
        cpal::SampleFormat::F32 => dev.build_input_stream(
            &cfg.into(),
            move |d: &[f32], _| emit(d.chunks(ch).map(|f| f.iter().sum::<f32>() / ch as f32).collect()),
            err_fn,
            None,
        ),
        cpal::SampleFormat::I16 => dev.build_input_stream(
            &cfg.into(),
            move |d: &[i16], _| emit(d.chunks(ch).map(|f| f.iter().map(|x| *x as f32 / 32768.0).sum::<f32>() / ch as f32).collect()),
            err_fn,
            None,
        ),
        f => return Err(format!("unsupported sample format {f:?}")),
    }
    .map_err(|e| e.to_string())?;
    stream.play().map_err(|e| e.to_string())?;
    loop {
        let chunk = rx.recv_timeout(Duration::from_secs(3)).map_err(|_| "no audio from device")?;
        let bytes: Vec<u8> = chunk.iter().flat_map(|s| s.to_le_bytes()).collect();
        ws.send(Message::Binary(bytes.into())).map_err(|e| format!("send: {e}"))?;
    }
}
