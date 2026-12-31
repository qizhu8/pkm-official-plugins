//! Windows' own list of programs (shell:AppsFolder): what the Start menu shows, with the names and icons the user knows, apps of the Store as well.

use crate::core::frame::Bgra;
use crate::core::programs::{executable, Program};
use windows::core::{Interface, GUID, HSTRING, PCWSTR, PWSTR};
use windows::Win32::Foundation::{ERROR_INSUFFICIENT_BUFFER, ERROR_SUCCESS, HWND, PROPERTYKEY, SIZE};
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::Storage::Packaging::Appx::{GetApplicationUserModelId, GetPackagePathByFullName, GetPackagesByPackageFamily};
use windows::Win32::System::Com::*;
use windows::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
use windows::Win32::UI::Shell::*;

/// System.Link.TargetParsingPath: the file behind an entry.
const TARGET: PROPERTYKEY = PROPERTYKEY { fmtid: GUID::from_u128(0xb9b4b3fc_2b51_4a42_b5d8_324146afcf25), pid: 2 };
const FOLDER: &str = "shell:AppsFolder\\";

/// The shell wants a thread of the old kind.
fn on_shell<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> Option<T> {
    std::thread::spawn(move || unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
        let out = work();
        CoUninitialize();
        out
    }).join().ok()
}
unsafe fn taken(p: windows::core::Result<PWSTR>) -> String {
    let Ok(p) = p else { return String::new() };
    let text = p.to_string().unwrap_or_default();
    CoTaskMemFree(Some(p.0 as _));
    text
}
fn file_name(path: &str) -> &str { path.rsplit(['\\', '/']).next().unwrap_or("") }
fn is_exe(path: &str) -> bool { path.to_lowercase().ends_with(".exe") }

pub fn list() -> Vec<Program> {
    on_shell(|| unsafe {
        let mut out = Vec::new();
        let Ok(folder) = SHCreateItemFromParsingName::<_, _, IShellItem>(&HSTRING::from(FOLDER), None) else { return out };
        let Ok(all) = folder.BindToHandler::<_, IEnumShellItems>(None, &BHID_EnumItems) else { return out };
        loop {
            let mut one = [None];
            let mut n = 0;
            if all.Next(&mut one, Some(&mut n)).is_err() || n == 0 || out.len() >= 3000 { return out; }
            let Some(item) = one[0].take() else { return out };
            let (name, id) = (taken(item.GetDisplayName(SIGDN_NORMALDISPLAY)), taken(item.GetDisplayName(SIGDN_PARENTRELATIVEPARSING)));
            let path = item.cast::<IShellItem2>().map(|i| taken(i.GetString(&TARGET))).unwrap_or_default();
            // Entries that are no program: pages of the web, help, uninstallers of old kinds.
            let store = if path.is_empty() { of_store(&id) } else { None };
            let exe = store.clone().unwrap_or_else(|| if is_exe(&path) { file_name(&path).to_string() } else { String::new() });
            if name.is_empty() || id.is_empty() || exe.is_empty() { continue; }
            out.push(Program { id, name, exe, path, store: store.is_some() });
        }
    }).unwrap_or_default()
}

/// `Family!App` → the file it runs.
fn of_store(id: &str) -> Option<String> {
    let (family, app) = id.split_once('!')?;
    unsafe {
        let family = HSTRING::from(family);
        let (mut count, mut length) = (0u32, 0u32);
        if GetPackagesByPackageFamily(&family, &mut count, None, &mut length, None) != ERROR_INSUFFICIENT_BUFFER || count == 0 { return None; }
        let (mut names, mut buffer) = (vec![PWSTR::null(); count as usize], vec![0u16; length as usize]);
        if GetPackagesByPackageFamily(&family, &mut count, Some(names.as_mut_ptr()), &mut length, Some(PWSTR(buffer.as_mut_ptr()))) != ERROR_SUCCESS { return None; }
        let full = PCWSTR(names.first()?.0);
        let mut n = 0u32;
        let _ = GetPackagePathByFullName(full, &mut n, None);
        let mut path = vec![0u16; n as usize];
        if n == 0 || GetPackagePathByFullName(full, &mut n, Some(PWSTR(path.as_mut_ptr()))) != ERROR_SUCCESS { return None; }
        let folder = String::from_utf16_lossy(&path).trim_end_matches('\0').to_string();
        executable(&std::fs::read_to_string(format!("{folder}\\AppxManifest.xml")).ok()?, app)
    }
}

const SIDE: i32 = 80;
/// Its icon, as large as a dock needs on a sharp screen.
pub fn icon(id: &str) -> Option<Bgra> {
    let name = if id.get(1..3) == Some(":\\") { id.to_string() } else { format!("{FOLDER}{id}") };
    on_shell(move || unsafe {
        let item: IShellItemImageFactory = SHCreateItemFromParsingName(&HSTRING::from(name), None).ok()?;
        let picture = item.GetImage(SIZE { cx: SIDE, cy: SIDE }, SIIGBF_ICONONLY).ok()?;
        let mut info = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32, biWidth: SIDE, biHeight: -SIDE, biPlanes: 1, biBitCount: 32, ..Default::default() }, ..Default::default() };
        let mut data = vec![0u8; (SIDE * SIDE * 4) as usize];
        let dc = GetDC(None);
        let lines = GetDIBits(dc, picture, 0, SIDE as u32, Some(data.as_mut_ptr() as _), &mut info, DIB_RGB_COLORS);
        ReleaseDC(None, dc);
        let _ = DeleteObject(picture.into());
        (lines > 0).then_some(Bgra { width: SIDE as usize, height: SIDE as usize, data })
    }).flatten()
}

/// The list's id of a running program.
pub fn id_of(pid: u32) -> Option<String> {
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let (mut n, mut buffer) = (300u32, [0u16; 300]);
        let r = GetApplicationUserModelId(process, &mut n, Some(PWSTR(buffer.as_mut_ptr())));
        let _ = windows::Win32::Foundation::CloseHandle(process);
        (r == ERROR_SUCCESS && n > 1).then(|| String::from_utf16_lossy(&buffer[..n as usize - 1]))
    }
}

/// The user picks a picture himself, in Windows' own window.
pub fn picture() -> Option<String> {
    on_shell(|| unsafe {
        let open: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER).ok()?;
        let kinds = HSTRING::from("*.png;*.jpg;*.jpeg");
        let _ = open.SetFileTypes(&[Common::COMDLG_FILTERSPEC { pszName: PCWSTR(kinds.as_ptr()), pszSpec: PCWSTR(kinds.as_ptr()) }]);
        open.Show(None::<HWND>).ok()?;
        let path = taken(open.GetResult().ok()?.GetDisplayName(SIGDN_FILESYSPATH));
        (!path.is_empty()).then_some(path)
    }).flatten()
}

/// The user picks a file himself, in Windows' own window. A link leads to its program.
pub fn file() -> Option<Program> {
    on_shell(|| unsafe {
        let open: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER).ok()?;
        let (name, kinds) = (HSTRING::from("*.exe; *.lnk"), HSTRING::from("*.exe;*.lnk"));
        let _ = open.SetFileTypes(&[Common::COMDLG_FILTERSPEC { pszName: PCWSTR(name.as_ptr()), pszSpec: PCWSTR(kinds.as_ptr()) }]);
        open.Show(None::<HWND>).ok()?;
        let item = open.GetResult().ok()?;
        let path = taken(item.GetDisplayName(SIGDN_FILESYSPATH));
        let target = item.cast::<IShellItem2>().map(|i| taken(i.GetString(&TARGET))).unwrap_or_default();
        let path = if is_exe(&path) { path } else { target };
        let exe = file_name(&path).to_string();
        is_exe(&path).then(|| Program { id: path.clone(), name: exe[..exe.len() - 4].to_string(), exe, path, store: false })
    }).flatten()
}
