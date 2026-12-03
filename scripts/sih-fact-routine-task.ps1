# Registers the Windows task that runs the SIH fact routine on this PC:
# daily at 13:00 PC time (UTC+7) = 06:00 UK winter, 07:00 UK summer.
# The routine itself skips a second run on the same day.
# Run once in PowerShell (no admin needed, current user only):
#   powershell -ExecutionPolicy Bypass -File scripts\sih-fact-routine-task.ps1
# Remove: Unregister-ScheduledTask -TaskName "SIH fact candidate" -Confirm:$false
$repo = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node).Source
$python = (Get-Command python).Source
$script = Join-Path $repo 'scripts\sih-fact-routine.js'
$action = New-ScheduledTaskAction -Execute $node `
  -Argument "`"$script`" python=`"$python`"" -WorkingDirectory $repo
$daily = New-ScheduledTaskTrigger -Daily -At 1:00pm
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable `
  -ExecutionTimeLimit (New-TimeSpan -Hours 2) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName 'SIH fact candidate' -Action $action `
  -Trigger $daily -Settings $settings `
  -Description 'SIH -> eu_report/candidate/sih (docs/sih-fact-candidate.md)' -Force
Write-Host "Registered. Log: $repo\logs\sih-fact-routine.log"
