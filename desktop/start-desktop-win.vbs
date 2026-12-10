Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = "D:\WorkHub\TalkTalk"
sh.Run """D:\WorkHub\TalkTalk\node_modules\electron\dist\electron.exe"" .", 0, False
