' Start the ticker server with no window.
' The scheduled task "Ticker server" runs this file at logon.
Dim shell, fso, folder, node, nodeFile, command

Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
folder = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = folder

' The installer writes the full path of node.exe here.
node = "node"
nodeFile = folder & "\autostart-node.txt"
If fso.FileExists(nodeFile) Then
  node = fso.OpenTextFile(nodeFile, 1).ReadAll
  node = Replace(Replace(Trim(node), vbCr, ""), vbLf, "")
  If node = "" Then node = "node"
End If

' Empty NODE_OPTIONS, ask the server to log to out\server.log, then start it hidden.
' The server rotates that log itself at 5 MB.
command = "cmd /c set ""NODE_OPTIONS="" && set ""TICKER_LOG=1"" && """ & node & """ server.js"
shell.Run command, 0, False
