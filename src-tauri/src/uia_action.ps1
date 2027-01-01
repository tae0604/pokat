$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
function Read-PokatValue([string]$value) {
    [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($value))
}
function Finish-PokatAction([string]$state, [string]$detail) {
    [pscustomobject]@{state=$state;detail=$detail} | ConvertTo-Json -Compress
    exit 0
}
$root = [Windows.Automation.AutomationElement]::FromHandle([IntPtr]::new([long]$env:PK_HWND))
$title = Read-PokatValue $env:PK_TITLE
$label = Read-PokatValue $env:PK_LABEL
if (!$root -or $root.Current.Name -cne $title) { Finish-PokatAction 'changed' 'window' }
$condition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,$label)
$matchesFound = $root.FindAll([Windows.Automation.TreeScope]::Descendants,$condition)
$controls = @($matchesFound | Where-Object {
    $_.Current.IsEnabled -and !$_.Current.IsOffscreen -and !$_.Current.IsPassword -and
    $_.Current.ControlType.ProgrammaticName -eq ('ControlType.' + $env:PK_KIND)
})
if ($controls.Count -ne 1) { Finish-PokatAction 'ambiguous' ([string]$controls.Count) }
$element = $controls[0]
if ($root.Current.Name -cne $title -or $element.Current.Name -cne $label) { Finish-PokatAction 'changed' 'control' }
switch ($env:PK_KIND) {
    'CheckBox' {
        $toggle = $element.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern)
        if ($toggle.Current.ToggleState.ToString() -ne $env:PK_DESIRED) { $toggle.Toggle() }
        Start-Sleep -Milliseconds 150
        if ($toggle.Current.ToggleState.ToString() -eq $env:PK_DESIRED) { Finish-PokatAction 'verified' $env:PK_DESIRED }
    }
    { $_ -in 'TabItem','RadioButton','ListItem' } {
        $select = $element.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern)
        if (!$select.Current.IsSelected) { $select.Select() }
        Start-Sleep -Milliseconds 150
        if ($select.Current.IsSelected) { Finish-PokatAction 'verified' 'selected' }
    }
    default {
        $invoke = $element.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern)
        $invoke.Invoke()
        Finish-PokatAction 'invoked' 'check_result'
    }
}
Finish-PokatAction 'unknown' 'check_result'
