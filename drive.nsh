!macro customInit
  ReadRegStr $prevRoot HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${If} $prevRoot != ""
    ${GetParent} "$prevRoot" $prevRoot
  ${EndIf}
  StrCpy $0 $INSTDIR 2
  ${If} $0 == "C:"
    StrCpy $INSTDIR "E:\AICreativeStudio\${APP_FILENAME}"
    IfFileExists "E:\*.*" +2 0
    StrCpy $INSTDIR "D:\AICreativeStudio\${APP_FILENAME}"
  ${EndIf}
  IfSilent 0 validAIStudio
  Call .onVerifyInstDir
  validAIStudio:
!macroend
!macro customInstall
  ${If} $prevRoot != ""
    FileOpen $0 "$INSTDIR\previous-parent.txt" w
    FileWriteUTF16LE $0 "$prevRoot"
    FileClose $0
  ${EndIf}
!macroend
!macro customHeader
  !ifndef BUILD_UNINSTALLER
  Var prevRoot
    Function .onVerifyInstDir
      IfFileExists "$INSTDIR\studio.db" 0 +2
      Abort
      IfFileExists "$INSTDIR\AIStudioData-*" 0 +2
      Abort
      IfFileExists "$INSTDIR\profile-link.json" 0 +2
      Abort
      IfFileExists "$INSTDIR\studio-before-*.db" 0 +2
      Abort
      StrLen $0 $INSTDIR
      ${If} $0 <= 3
        Abort
      ${EndIf}
      StrCpy $0 $INSTDIR 2
      StrCpy $1 $INSTDIR 1 1
      ${If} $0 == "C:"
      ${OrIf} $0 == "A:"
      ${OrIf} $0 == "B:"
      ${OrIf} $1 != ":"
        IfSilent 0 +2
        Quit
        Abort
      ${EndIf}
    FunctionEnd
  !endif
!macroend


