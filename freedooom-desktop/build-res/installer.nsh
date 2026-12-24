; Check for the exact executable with the bundled NSIS plugin. This also works on hosts
; where PowerShell or the tasklist/findstr command pipeline isn't available.
!macro customCheckAppRunning
  ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    checkRunning:
    ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $R0
    ${nsProcess::Unload}
    ${If} $R0 == 0
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Close Melora Movies and click Retry to continue." /SD IDCANCEL IDRETRY checkRunning
      Quit
    ${EndIf}
  ${EndIf}
!macroend
