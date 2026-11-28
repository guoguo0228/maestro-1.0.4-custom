"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.inspectSolidWorks = inspectSolidWorks;
const node_child_process_1 = require("node:child_process");
const node_path_1 = require("node:path");
const node_util_1 = require("node:util");
const run = (0, node_util_1.promisify)(node_child_process_1.execFile);
// Use Windows PowerShell for its .NET Framework running-object table support.
// Neither the executable path nor the script is supplied by the renderer.
const inspect = String.raw `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$status = @{state='unavailable'}
$class = Get-Item -LiteralPath 'Registry::HKEY_CLASSES_ROOT\SldWorks.Application\CLSID' -ErrorAction SilentlyContinue
if ($class) {
  $server = Get-Item -LiteralPath ('Registry::HKEY_CLASSES_ROOT\CLSID\' + $class.GetValue('') + '\LocalServer32') -ErrorAction SilentlyContinue
  if ($server -and $server.GetValue('') -match '^\s*"?(.+?\\SLDWORKS\.exe)"?(?:\s|$)') {
    $exe = [Environment]::ExpandEnvironmentVariables($Matches[1])
    if ([IO.File]::Exists($exe)) {
      $fileVersion = [Diagnostics.FileVersionInfo]::GetVersionInfo($exe)
      $status = @{state='stopped'; year=(1992+$fileVersion.FileMajorPart); revision=$fileVersion.FileVersion}
      $sessionId = [Diagnostics.Process]::GetCurrentProcess().SessionId
      $running = Get-Process -Name SLDWORKS -ErrorAction SilentlyContinue | Where-Object SessionId -eq $sessionId
      if ($running) {
        $status.state = 'busy'
        try {
          $sw = [Runtime.InteropServices.Marshal]::GetActiveObject('SldWorks.Application')
          $dispatch = [Type]::GetTypeFromProgID('SldWorks.Application')
          $flags = [Reflection.BindingFlags]'GetProperty,InvokeMethod'
          $rev = $dispatch.InvokeMember('RevisionNumber',$flags,$null,$sw,$null)
          $doc = $dispatch.InvokeMember('ActiveDoc',$flags,$null,$sw,$null)
          if ($doc) {
            $status.document = @{
              title=$dispatch.InvokeMember('GetTitle',$flags,$null,$doc,$null)
              path=$dispatch.InvokeMember('GetPathName',$flags,$null,$doc,$null)
            }
          }
          $status.revision = $rev
          $status.year = 1992 + [int]($rev.Split('.')[0])
          $status.state = 'running'
        } catch { }
      } elseif ($launch) {
        Start-Process -FilePath $exe
        $status.state = 'starting'
      }
    }
  }
}
$status | ConvertTo-Json -Compress
`;
let launchInProgress;
async function query(launch) {
    if (process.platform !== 'win32')
        return { state: 'unavailable' };
    const ps = (0, node_path_1.join)(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
    const script = Buffer.from(`$launch = $${launch}\n${inspect}`, 'utf16le').toString('base64');
    const { stdout } = await run(ps, ['-NoProfile', '-NonInteractive', '-EncodedCommand', script], {
        windowsHide: true, timeout: 12000, encoding: 'utf8',
    });
    return JSON.parse(stdout.trim());
}
function inspectSolidWorks(launch = false) {
    if (!launch)
        return query(false);
    return launchInProgress ?? (launchInProgress = query(true).finally(() => { launchInProgress = undefined; }));
}
