# --- hub-cli ---
Register-ArgumentCompleter -Native -CommandName hub, hub-cli -ScriptBlock {
    param($wordToComplete, $commandAst, $cursorPosition)
    $cmds = 'models','accounts','login','logout','ask','chat','resume','sessions','history','use','skills','run','mcp','theme','help'
    $providers = 'codex','claude','oc','higgsfield','anthropic','openai','google','xai','openrouter','brave','tavily'
    $mcp = 'list','tools','call','add','remove','enable','disable','import','sync'
    $words = $commandAst.CommandElements | ForEach-Object { $_.ToString() }
    $pool = if ($words.Count -le 2) { $cmds } elseif ($words[1] -in 'login','logout','models') { $providers } elseif ($words[1] -eq 'mcp') { $mcp } else { @() }
    $pool | Where-Object { $_ -like "$wordToComplete*" } | ForEach-Object {
        [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_)
    }
}
# --- fin hub-cli ---
