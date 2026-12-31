//! The microphone while the user shows something: 16 kHz, one channel, a tenth of a second at a time, straight to the plugin. It is written
//! nowhere, and it is off as soon as this is dropped.

use crate::show::Mic;
use crate::Shared;
use base64::Engine as _;
use serde_json::json;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use std::time::Duration;
use windows::Win32::Media::Audio::*;

const PIECE: usize = 3200;
const PIECES: usize = 8;
/// Windows gives silence, not an error, when its settings keep programs from the microphone.
const SILENT: usize = 40;

struct On { name: String, off: Arc<AtomicBool>, thread: Option<std::thread::JoinHandle<()>> }
impl Mic for On { fn device(&self) -> String { if self.name.is_empty() { device() } else { self.name.clone() } } }
impl Drop for On {
    fn drop(&mut self) {
        self.off.store(true, Ordering::SeqCst);
        if let Some(t) = self.thread.take() { let _ = t.join(); }
    }
}

/// What Windows calls the microphone it chose: the one he can change in its settings.
pub fn device() -> String {
    unsafe {
        let (mut id, mut flags) = (u32::MAX, 0u32);
        // DRVM_MAPPER_PREFERRED_GET
        let _ = waveInMessage(Some(HWAVEIN(WAVE_MAPPER as usize as _)), 0x2015, Some(std::ptr::addr_of_mut!(id) as usize), Some(std::ptr::addr_of_mut!(flags) as usize));
        let mut caps = WAVEINCAPSW::default();
        let id = if id == u32::MAX { 0 } else { id as usize };
        if waveInGetDevCapsW(id, &mut caps, std::mem::size_of::<WAVEINCAPSW>() as u32) != 0 { return String::new(); }
        let name = std::ptr::read_unaligned(std::ptr::addr_of!(caps.szPname));
        String::from_utf16_lossy(&name[..name.iter().position(|c| *c == 0).unwrap_or(name.len())])
    }
}

fn name_of(id: usize) -> Option<String> {
    let mut caps = WAVEINCAPSW::default();
    if unsafe { waveInGetDevCapsW(id, &mut caps, std::mem::size_of::<WAVEINCAPSW>() as u32) } != 0 { return None; }
    let name = unsafe { std::ptr::read_unaligned(std::ptr::addr_of!(caps.szPname)) };
    Some(String::from_utf16_lossy(&name[..name.iter().position(|c| *c == 0).unwrap_or(name.len())]))
}
pub fn all() -> Vec<String> { (0..unsafe { waveInGetNumDevs() } as usize).filter_map(name_of).collect() }

/// `wanted`: one of them by its name; gone, or empty: the one Windows takes.
pub fn open(shared: Arc<Shared>, wanted: &str) -> Result<Box<dyn Mic>, String> {
    let which = all().iter().position(|n| n == wanted);
    let (id, name) = which.map_or((WAVE_MAPPER, String::new()), |i| (i as u32, wanted.to_string()));
    let off = Arc::new(AtomicBool::new(false));
    let (ready, is) = mpsc::channel();
    let over = off.clone();
    let thread = std::thread::spawn(move || unsafe {
        let format = WAVEFORMATEX { wFormatTag: WAVE_FORMAT_PCM as u16, nChannels: 1, nSamplesPerSec: 16_000, nAvgBytesPerSec: 32_000, nBlockAlign: 2, wBitsPerSample: 16, cbSize: 0 };
        let mut device = HWAVEIN::default();
        let r = waveInOpen(Some(&mut device), id, &format, None, None, CALLBACK_NULL);
        if r != 0 {
            // 2: no such device; 6: no driver.
            let _ = ready.send(Err(if matches!(r, 2 | 6) { "no-microphone".to_string() } else { format!("Windows does not open the microphone ({r})") }));
            return;
        }
        let mut data = vec![[0u8; PIECE]; PIECES];
        let mut heads: Vec<WAVEHDR> = data.iter_mut().map(|d| WAVEHDR { lpData: windows::core::PSTR(d.as_mut_ptr()), dwBufferLength: PIECE as u32, ..Default::default() }).collect();
        let size = std::mem::size_of::<WAVEHDR>() as u32;
        for h in &mut heads {
            waveInPrepareHeader(device, h, size);
            waveInAddBuffer(device, h, size);
        }
        waveInStart(device);
        let _ = ready.send(Ok(()));
        let (mut next, mut still) = (0, 0);
        while !over.load(Ordering::SeqCst) {
            // Volatile: Windows writes it from elsewhere.
            if std::ptr::read_volatile(std::ptr::addr_of!(heads[next].dwFlags)) & WHDR_DONE == 0 {
                std::thread::sleep(Duration::from_millis(10));
                continue;
            }
            let n = heads[next].dwBytesRecorded as usize;
            let part = &data[next][..n.min(PIECE)];
            still = if part.iter().all(|b| *b == 0) { still + 1 } else { 0 };
            if still == SILENT { shared.emit(json!({ "event": "show.mic", "why": "denied" })); }
            shared.emit(json!({ "event": "show.sound", "data": base64::engine::general_purpose::STANDARD.encode(part) }));
            heads[next].dwBytesRecorded = 0;
            waveInAddBuffer(device, &mut heads[next], size);
            next = (next + 1) % PIECES;
        }
        waveInReset(device);
        for h in &mut heads { waveInUnprepareHeader(device, h, size); }
        waveInClose(device);
        data.iter_mut().for_each(|d| d.fill(0));
    });
    is.recv().map_err(|_| "the microphone ended".to_string())??;
    Ok(Box::new(On { name, off, thread: Some(thread) }))
}
