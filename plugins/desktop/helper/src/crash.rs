//! Native errors (an access violation inside Windows, a driver or our own calls), which no panic handler sees: one
//! stderr line each with the code and the module, and whatever we hold down is let go before the process ends. Windows
//! may also swallow such an error inside a window procedure and carry on; then this line is the only trace.

use crate::core::{held, report};
use std::sync::atomic::{AtomicU32, Ordering};
use windows::core::PCWSTR;
use windows::Win32::Foundation::HMODULE;
use windows::Win32::System::Diagnostics::Debug::*;
use windows::Win32::System::LibraryLoader::*;

const CONTINUE_SEARCH: i32 = 0;
/// Access violation, illegal instruction, in-page error, integer division by zero, privileged instruction, stack overflow.
const TOLD: [u32; 6] = [0xC000_0005, 0xC000_001D, 0xC000_0006, 0xC000_0094, 0xC000_0096, 0xC000_00FD];
static SEEN: AtomicU32 = AtomicU32::new(0);

/// `module.dll+0x1234` of an address.
fn place(address: usize) -> String {
    unsafe {
        let mut module = HMODULE::default();
        let flags = GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT;
        if GetModuleHandleExW(flags, PCWSTR(address as *const u16), &mut module).is_err() {
            return format!("0x{address:X}");
        }
        let mut buf = [0u16; 260];
        let n = GetModuleFileNameW(Some(module), &mut buf) as usize;
        let full = String::from_utf16_lossy(&buf[..n.min(buf.len())]);
        format!("{}+0x{:X}", full.rsplit(['\\', '/']).next().unwrap_or(""), address - module.0 as usize)
    }
}

fn code_and_address(info: *const EXCEPTION_POINTERS) -> Option<(u32, usize)> {
    let record = unsafe { info.as_ref()?.ExceptionRecord.as_ref()? };
    Some((record.ExceptionCode.0 as u32, record.ExceptionAddress as usize))
}

unsafe extern "system" fn first_chance(info: *mut EXCEPTION_POINTERS) -> i32 {
    if let Some((code, address)) = code_and_address(info).filter(|(code, _)| TOLD.contains(code)) {
        // On an overflowed stack there is no room to format; the exit code tells it.
        if code != 0xC000_00FD && SEEN.fetch_add(1, Ordering::SeqCst) < 5 {
            report::stderr(&format!("native error 0x{code:08X} in {}", place(address)));
        }
    }
    CONTINUE_SEARCH
}

unsafe extern "system" fn unhandled(_info: *const EXCEPTION_POINTERS) -> i32 {
    crate::win::release(&held::take());
    CONTINUE_SEARCH
}

pub fn install() {
    unsafe {
        AddVectoredExceptionHandler(0, Some(first_chance));
        SetUnhandledExceptionFilter(Some(unhandled));
    }
}
