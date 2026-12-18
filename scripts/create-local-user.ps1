$ErrorActionPreference = 'Stop'
$email = (Read-Host 'Local test email').Trim()
$password = Read-Host 'Local test password (6+ characters)' -AsSecureString
$credential = [PSCredential]::new($email, $password)
$body = @{ email = $email; password = $credential.GetNetworkCredential().Password; returnSecureToken = $false } | ConvertTo-Json
try {
    $null = Invoke-RestMethod -Method Post -ContentType 'application/json' -Body $body -Uri 'http://127.0.0.1:19099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key'
    Write-Output 'Local test account created.'
} catch {
    throw 'Local account creation failed. Check the Auth Emulator, email availability and password length.'
} finally {
    Remove-Variable body,credential,password
}
