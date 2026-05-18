const { exec } = require('child_process');

exec(`osascript -e 'tell application "System Events" to get name of every application process whose visible is true'`, (err, stdout) => {
    const apps = stdout.trim().split(', ');
    let combinedScript = '';
    apps.forEach(app => {
        combinedScript += `
try
    tell application "${app}"
        close (every window whose name contains "Terminal")
    end tell
end try\n`;
    });
    console.log(combinedScript);
});
