Set WshShell = CreateObject("WScript.Shell")
Set FSO = CreateObject("Scripting.FileSystemObject")
appDir = FSO.GetParentFolderName(WScript.ScriptFullName)
WshShell.CurrentDirectory = appDir
electronExe = appDir & "\node_modules\electron\dist\electron.exe"
If FSO.FileExists(electronExe) Then
  WshShell.Run """" & electronExe & """ .", 0, False
Else
  WshShell.Run "cmd /c npx.cmd electron .", 0, False
End If
