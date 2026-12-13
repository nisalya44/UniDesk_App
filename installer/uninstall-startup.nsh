; Add these lines to the uninstall section of the UniDesk installer (NSIS).
; They remove the "launch at startup" entry for the current user. No admin needed.
DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "UniDesk"
DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "UniDesk"
