param([int]$p, [string]$out)
Add-Type -Path "$PSScriptRoot\picture.cs"; Add-Type -Path "$PSScriptRoot\probe.cs"
$w = [long](Get-Process -Id $p).MainWindowHandle
for ($i = 0; $i -lt 4; $i++) {
  [FcPicture]::Away($w, 259, 106); Start-Sleep -m 300; 'on  ' + [FcPicture]::Measure($p, 5)
  [FcPicture]::Away($w, -6000, 200); Start-Sleep -m 300; 'off ' + [FcPicture]::Measure($p, 5)
}
[FcPicture]::Away($w, 259, 106)
