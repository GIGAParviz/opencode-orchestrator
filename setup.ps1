$node = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $node) {
    [Console]::Error.WriteLine('node was not found on PATH. Install Node.js and run setup again.')
    exit 1
}

$nodeArgs = @((Join-Path $PSScriptRoot 'setup.mjs')) + $args
if ($env:OS -eq 'Windows_NT' -and
    ($PSVersionTable.PSVersion -lt [version]'7.3' -or $PSNativeCommandArgumentPassing -eq 'Legacy')) {
    # Legacy argument passing leaves explicit quotes intact; escape for Windows argv parsing.
    $nodeArgs = foreach ($arg in $nodeArgs) {
        '"' + ($arg -replace '(\\*)"', '$1$1\"' -replace '(\\+)$', '$1$1') + '"'
    }
}
& $node @nodeArgs
exit $LASTEXITCODE
