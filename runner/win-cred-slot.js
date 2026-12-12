import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";

const TARGET_NAME = "gemini:antigravity";

let credLockChain = Promise.resolve();

export function withWinCredLock(fn) {
  const run = credLockChain.then(fn, fn);
  credLockChain = run.catch(() => {});
  return run;
}

export function getWinCredPath(slotId, slotsDir) {
  const safeId =
    !slotId || slotId === "agy:default"
      ? "_default"
      : String(slotId).replace(/^agy:/, "").replace(/[^a-zA-Z0-9._-]/g, "_");
  return path.join(slotsDir, safeId, "win-cred.dpapi");
}

function runPsScript(scriptText, envExtra = {}) {
  return new Promise((resolve) => {
    const encoded = Buffer.from(scriptText, "utf16le").toString("base64");
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
      {
        env: { ...process.env, ...envExtra },
        windowsHide: true,
        timeout: 15000,
      },
      (err, stdout, stderr) => {
        if (err) {
          const out = String(stdout || "").trim();
          const errStr = String(stderr || err.message || "").trim();
          console.warn("[win-cred-slot] PowerShell error:", errStr.slice(0, 300));
          resolve({ ok: false, out, err: errStr });
          return;
        }
        resolve({ ok: true, out: String(stdout || "").trim(), err: String(stderr || "").trim() });
      }
    );
  });
}

const PS_CSHARP_HEADER = `
Add-Type -AssemblyName System.Security
Add-Type -ReferencedAssemblies System.Security -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Security.Cryptography;

public class TalkTalkWinCred {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct CREDENTIAL {
    public int Flags;
    public int Type;
    public string TargetName;
    public string Comment;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
    public int CredentialBlobSize;
    public IntPtr CredentialBlob;
    public int Persist;
    public int AttributeCount;
    public IntPtr Attributes;
    public string TargetAlias;
    public string UserName;
  }

  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool CredRead(string target, int type, int reservedFlag, out IntPtr credentialPtr);

  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool CredWrite([In] ref CREDENTIAL userCredential, int flags);

  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool CredDelete(string target, int type, int flags);

  [DllImport("advapi32.dll", SetLastError = true)]
  public static extern void CredFree(IntPtr cred);

  public static string ExportDpapi(string target, string filePath) {
    IntPtr ptr;
    if (!CredRead(target, 1, 0, out ptr)) {
      return "MISSING";
    }
    try {
      var cred = (CREDENTIAL)Marshal.PtrToStructure(ptr, typeof(CREDENTIAL));
      byte[] blob = new byte[cred.CredentialBlobSize];
      if (cred.CredentialBlobSize > 0 && cred.CredentialBlob != IntPtr.Zero) {
        Marshal.Copy(cred.CredentialBlob, blob, 0, cred.CredentialBlobSize);
      }
      byte[] protectedBytes = ProtectedData.Protect(blob, null, DataProtectionScope.CurrentUser);
      string userName = cred.UserName ?? "";
      string payload = Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(userName)) + "\\n" + cred.Persist + "\\n" + Convert.ToBase64String(protectedBytes);
      string dir = System.IO.Path.GetDirectoryName(filePath);
      if (!string.IsNullOrEmpty(dir)) System.IO.Directory.CreateDirectory(dir);
      System.IO.File.WriteAllText(filePath, payload, System.Text.Encoding.UTF8);
      return "OK";
    } finally {
      CredFree(ptr);
    }
  }

  public static string ImportDpapi(string target, string filePath) {
    if (!System.IO.File.Exists(filePath)) {
      CredDelete(target, 1, 0);
      return "CLEARED";
    }
    string[] lines = System.IO.File.ReadAllText(filePath, System.Text.Encoding.UTF8).Split(new[] { "\\r\\n", "\\n" }, StringSplitOptions.None);
    if (lines.Length < 3) return "INVALID";
    string userName = System.Text.Encoding.UTF8.GetString(Convert.FromBase64String(lines[0]));
    int persist = 2;
    int.TryParse(lines[1], out persist);
    if (persist <= 0) persist = 2;
    byte[] protectedBytes = Convert.FromBase64String(lines[2]);
    byte[] blob = ProtectedData.Unprotect(protectedBytes, null, DataProtectionScope.CurrentUser);
    IntPtr blobPtr = Marshal.AllocCoTaskMem(blob.Length);
    try {
      Marshal.Copy(blob, 0, blobPtr, blob.Length);
      var cred = new CREDENTIAL();
      cred.Flags = 0;
      cred.Type = 1;
      cred.TargetName = target;
      cred.Comment = null;
      cred.CredentialBlobSize = blob.Length;
      cred.CredentialBlob = blobPtr;
      cred.Persist = persist;
      cred.AttributeCount = 0;
      cred.Attributes = IntPtr.Zero;
      cred.TargetAlias = null;
      cred.UserName = string.IsNullOrEmpty(userName) ? null : userName;
      if (!CredWrite(ref cred, 0)) {
        return "ERR:" + Marshal.GetLastWin32Error();
      }
      return "OK";
    } finally {
      Array.Clear(blob, 0, blob.Length);
      Marshal.FreeCoTaskMem(blobPtr);
    }
  }

  public static string DeleteTarget(string target) {
    CredDelete(target, 1, 0);
    return "OK";
  }
}
"@
`;

export async function saveWinCredForSlot(slotId, slotsDir) {
  if (process.platform !== "win32") return { ok: true };
  const credPath = getWinCredPath(slotId, slotsDir);
  const script = `${PS_CSHARP_HEADER}\n[TalkTalkWinCred]::ExportDpapi($env:TT_TARGET, $env:TT_PATH)`;
  const res = await runPsScript(script, { TT_TARGET: TARGET_NAME, TT_PATH: credPath });
  return { ok: res.ok && (res.out.includes("OK") || res.out.includes("MISSING")), status: res.out, err: res.err };
}

export async function activateWinCredForSlot(slotId, slotsDir) {
  if (process.platform !== "win32") return { ok: true };
  const credPath = getWinCredPath(slotId, slotsDir);
  const script = `${PS_CSHARP_HEADER}\n[TalkTalkWinCred]::ImportDpapi($env:TT_TARGET, $env:TT_PATH)`;
  const res = await runPsScript(script, { TT_TARGET: TARGET_NAME, TT_PATH: credPath });
  return { ok: res.ok && (res.out.includes("OK") || res.out.includes("CLEARED")), status: res.out, err: res.err };
}

export async function clearWinCred() {
  if (process.platform !== "win32") return { ok: true };
  const script = `${PS_CSHARP_HEADER}\n[TalkTalkWinCred]::DeleteTarget($env:TT_TARGET)`;
  return await runPsScript(script, { TT_TARGET: TARGET_NAME });
}
