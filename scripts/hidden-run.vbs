' Launch a console program with NO window at all. Task Scheduler's "Hidden"
' flag only hides the task from the UI; a console exe still flashes a window
' for a few hundred ms under an interactive token. WScript.Shell.Run with
' window style 0 does not. Used by vmui-service and vmui-publish-* tasks.
'
'   wscript.exe hidden-run.vbs <exe> [args...]
'
Option Explicit
Dim sh, i, cmd, start, rc, errNum, errDesc
Set sh = CreateObject("WScript.Shell")
If WScript.Arguments.Count = 0 Then WScript.Quit 2
' "--wait" as the FIRST argument: wait for the child and return ITS exit code, so Task Scheduler's
' LastTaskResult shows a real failure. Without it this launcher exits 0 immediately and a job that has
' been failing for hours still looks green (2026-11-22: the agentq -> hub mirror returned HTTP 400 for
' 6.5 h while the task result stayed 0). Opt-in per task: a task that starts a long-lived service must
' not be waited on, or IgnoreNew would skip every later tick while it runs.
start = 0
If WScript.Arguments(0) = "--wait" Then start = 1
If start = 1 And WScript.Arguments.Count < 2 Then WScript.Quit 2
cmd = ""
For i = start To WScript.Arguments.Count - 1
    If InStr(WScript.Arguments(i), " ") > 0 Then
        cmd = cmd & """" & WScript.Arguments(i) & """ "
    Else
        cmd = cmd & WScript.Arguments(i) & " "
    End If
Next
' A launch failure (the exe does not exist, a mangled path in a task action) must NOT surface as the WSH
' error dialog: it is modal and wscript stays alive under it, so with --wait the task reads as running
' and IgnoreNew skips every later tick until someone clicks OK. Measured 2026-12-16..19: tasks registered
' with "...\PowerShell\7\..\pwsh.exe" and " ...\pwsh.exe " popped "The system cannot find the file
' specified" here. The failure goes to hidden-run.log beside this script and becomes the exit code
' (0x80070002 for a missing file), so Task Scheduler's LastTaskResult names it.
rc = 0
On Error Resume Next
' 0 = hidden window. False = do not wait (the launcher decides its own lifetime)
If start = 1 Then
    rc = sh.Run(cmd, 0, True)
Else
    sh.Run cmd, 0, False
End If
If Err.Number <> 0 Then
    errNum = Err.Number
    errDesc = Err.Description
    Err.Clear
    LogLaunchFailure errNum, errDesc, cmd
    WScript.Quit errNum
End If
On Error GoTo 0
WScript.Quit rc

Sub LogLaunchFailure(num, desc, line)
    On Error Resume Next
    Dim fso, f, n
    n = Now
    Set fso = CreateObject("Scripting.FileSystemObject")
    Set f = fso.OpenTextFile(fso.BuildPath(fso.GetParentFolderName(WScript.ScriptFullName), "hidden-run.log"), 8, True)
    f.WriteLine Year(n) & "-" & Right("0" & Month(n), 2) & "-" & Right("0" & Day(n), 2) & "T" & _
        Right("0" & Hour(n), 2) & ":" & Right("0" & Minute(n), 2) & ":" & Right("0" & Second(n), 2) & _
        " launch-failed 0x" & Hex(num) & " " & desc & " | " & line
    f.Close
End Sub
