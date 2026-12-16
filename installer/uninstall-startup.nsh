; Included by electron-builder (nsis.include). On uninstall it removes the
; "launch at startup" entry for the current user. No admin needed.
!macro customUnInstall
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "UniDesk"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "UniDesk"
!macroend
