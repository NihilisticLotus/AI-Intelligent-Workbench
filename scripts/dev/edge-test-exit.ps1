param(
  [Parameter(Mandatory=$true)][string]$TestProfile,
  [Parameter(Mandatory=$true)][string]$BrowserName,
  [switch]$CountOnly
)
$ErrorActionPreference = 'Stop'
$folder = Get-Item -LiteralPath $TestProfile -ErrorAction SilentlyContinue
if (!$folder) { Write-Output 0; exit 0 }
$tempDirectory = Get-Item -LiteralPath ([IO.Path]::GetTempPath())
if ($folder.Name -notin @('edge','browser') -or $folder.Parent.Name -notmatch '^aic-[a-z0-9-]+-[A-Za-z0-9]{6}$' -or
    $folder.Parent.Parent.FullName.TrimEnd('\') -ne $tempDirectory.FullName.TrimEnd('\') -or
    $folder.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint) -or $folder.Parent.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) {
  throw 'Unexpected temporary test directory'
}
$longPath = Join-Path (Join-Path $tempDirectory.FullName $folder.Parent.Name) $folder.Name
$paths = @($TestProfile, $folder.FullName, $longPath) |
  Where-Object { $_ } | Sort-Object -Unique
$patterns = foreach ($p in $paths) {
  $q = [regex]::Escape($p)
  '(?:^|\s)(?:"--user-data-dir=' + $q + '"|--user-data-dir="' + $q + '"|--user-data-dir=' + $q + ')(?=\s|$)'
}
$pattern = $patterns -join '|'
function Get-TestProcess {
  Get-CimInstance Win32_Process -Filter ("Name='" + $BrowserName.Replace("'","''") + "'") |
    Where-Object { $_.CommandLine -match $pattern }
}
$remaining = @(Get-TestProcess)
if ($CountOnly) { Write-Output $remaining.Count; exit 0 }
$deadline = [DateTime]::UtcNow.AddSeconds(4)
while ($remaining.Count -gt 0 -and [DateTime]::UtcNow -lt $deadline) {
  Start-Sleep -Milliseconds 200
  $remaining = @(Get-TestProcess)
}
if ($remaining.Count -gt 0) {
  foreach ($process in $remaining) {
    $live = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $process.ProcessId)
    if ($live -and $live.CreationDate -eq $process.CreationDate -and $live.Name -eq $BrowserName -and $live.CommandLine -match $pattern) {
      Invoke-CimMethod -InputObject $live -MethodName Terminate -ErrorAction SilentlyContinue | Out-Null
    }
  }
  $deadline = [DateTime]::UtcNow.AddSeconds(4)
  do {
    Start-Sleep -Milliseconds 200
    $remaining = @(Get-TestProcess)
  } while ($remaining.Count -gt 0 -and [DateTime]::UtcNow -lt $deadline)
}
Write-Output $remaining.Count
