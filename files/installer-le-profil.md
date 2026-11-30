# Profil PowerShell de hub-cli (à installer une fois, depuis TON PowerShell)

Windows Defender (accès contrôlé aux dossiers) empêche l'outil de créer ce fichier dans Documents.
Dans ton PowerShell, colle UNE ligne :

    New-Item -Force $PROFILE | Out-Null; Get-Content C:\brain\projects\hub-cli\files\profil-powershell.ps1 | Set-Content $PROFILE -Encoding UTF8

Ensuite ouvre un nouveau PowerShell : `hub <Tab>` complète les commandes. Sans ce profil, `hub` et `hub-cli` marchent déjà.
