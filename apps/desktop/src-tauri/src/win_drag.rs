#[cfg(windows)]
pub mod platform {
    use std::path::Path;
    use windows::core::{implement, BOOL, HSTRING, HRESULT};
    use windows::Win32::Foundation::{DRAGDROP_S_CANCEL, DRAGDROP_S_DROP, DRAGDROP_S_USEDEFAULTCURSORS, S_OK};
    use windows::Win32::System::Com::IDataObject;
    use windows::Win32::System::Ole::{
        DoDragDrop, IDropSource, IDropSource_Impl, OleInitialize, DROPEFFECT, DROPEFFECT_COPY,
        DROPEFFECT_NONE,
    };
    use windows::Win32::System::SystemServices::{MK_LBUTTON, MODIFIERKEYS_FLAGS};
    use windows::Win32::UI::Shell::{
        BHID_DataObject, ILCreateFromPathW, ILFree, SHCreateShellItemArrayFromIDLists,
    };

    #[implement(IDropSource)]
    struct DawDropSource;

    #[allow(non_snake_case)]
    impl IDropSource_Impl for DawDropSource_Impl {
        fn QueryContinueDrag(
            &self,
            fescapepressed: BOOL,
            grfkeystate: MODIFIERKEYS_FLAGS,
        ) -> HRESULT {
            if fescapepressed.as_bool() {
                DRAGDROP_S_CANCEL
            } else if (grfkeystate & MK_LBUTTON) == MODIFIERKEYS_FLAGS(0) {
                DRAGDROP_S_DROP
            } else {
                S_OK
            }
        }

        fn GiveFeedback(&self, _dweffect: DROPEFFECT) -> HRESULT {
            DRAGDROP_S_USEDEFAULTCURSORS
        }
    }

    /// Starts a native Windows Shell OLE drag-and-drop operation for the given file path.
    /// Must be invoked on the Win32 main UI (STA) thread.
    pub fn start_native_file_drag(path: &Path) -> Result<String, String> {
        let canonical = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
        // Strip extended-length verbatim prefix `\\?\` so external DAWs & Shell PIDLs accept it cleanly.
        let raw_str = canonical.to_string_lossy();
        let clean_path = raw_str.strip_prefix(r"\\?\").unwrap_or(&raw_str);
        let wide_path = HSTRING::from(clean_path);

        unsafe {
            // Ensure OLE is initialized on this STA thread (S_FALSE or RPC_E_CHANGED_MODE is safe).
            let _ = OleInitialize(None);

            let pidl = ILCreateFromPathW(&wide_path);
            if pidl.is_null() {
                return Err(format!("Windows Shell could not locate file: {clean_path}"));
            }

            let pidls = [pidl as *const _];
            let shell_array_res = SHCreateShellItemArrayFromIDLists(&pidls);
            ILFree(Some(pidl));

            let shell_array = shell_array_res
                .map_err(|e| format!("SHCreateShellItemArrayFromIDLists failed: {e}"))?;

            let data_object: IDataObject = shell_array
                .BindToHandler(None, &BHID_DataObject)
                .map_err(|e| format!("Failed to create Shell IDataObject: {e}"))?;

            let drop_source: IDropSource = DawDropSource.into();
            let mut effect = DROPEFFECT_NONE;
            let hr = DoDragDrop(&data_object, &drop_source, DROPEFFECT_COPY, &mut effect);

            if hr == DRAGDROP_S_DROP && effect != DROPEFFECT_NONE {
                Ok("dropped".to_string())
            } else if hr == DRAGDROP_S_CANCEL || hr == DRAGDROP_S_DROP {
                Ok("cancelled".to_string())
            } else {
                Err(format!("DoDragDrop returned HRESULT 0x{:08x}", hr.0 as u32))
            }
        }
    }
}

#[cfg(not(windows))]
pub mod platform {
    use std::path::Path;

    pub fn start_native_file_drag(_path: &Path) -> Result<String, String> {
        Err("Native OLE file drag-out is currently implemented for Windows desktop builds.".to_string())
    }
}
