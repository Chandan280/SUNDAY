const fs = require('fs');
const path = require('path');
const os = require('os');
const { exec } = require('child_process');

const DEFAULT_BACKUP_DIR = path.join(os.homedir(), 'Desktop', 'SUNDAY_Backups');
const FALLBACK_BACKUP_DIR = path.join(__dirname, '..', 'backups');
const MAX_VERSIONS = 10;
const RETENTION_DAYS = 30;
let activeBackupDir = null;
let backupStorageWarning = null;

function ensureWritableDirectory(dirPath) {
    fs.mkdirSync(dirPath, { recursive: true });
    fs.accessSync(dirPath, fs.constants.W_OK);
    return dirPath;
}

function getBackupDir() {
    if (activeBackupDir) {
        return activeBackupDir;
    }

    const candidates = [
        process.env.SUNDAY_BACKUP_DIR,
        DEFAULT_BACKUP_DIR,
        FALLBACK_BACKUP_DIR
    ].filter(Boolean);

    for (const candidate of candidates) {
        try {
            activeBackupDir = ensureWritableDirectory(candidate);
            return activeBackupDir;
        } catch (error) {
            backupStorageWarning = `Backup directory unavailable: ${candidate} (${error.code || error.message})`;
            console.warn(`[BACKUP] ${backupStorageWarning}`);
        }
    }

    throw new Error('No writable backup directory available');
}

function getBackupManifestFile() {
    return path.join(getBackupDir(), 'manifest.json');
}

// Load or create backup manifest
function loadManifest() {
    const manifestFile = getBackupManifestFile();
    if (fs.existsSync(manifestFile)) {
        try {
            const data = fs.readFileSync(manifestFile, 'utf8');
            return JSON.parse(data);
        } catch (error) {
            console.error('[BACKUP] Failed to load manifest, creating new one');
            return { backups: [] };
        }
    }
    return { backups: [] };
}

function saveManifest(manifest) {
    fs.writeFileSync(getBackupManifestFile(), JSON.stringify(manifest, null, 2), 'utf8');
}

function createBackup(filePath) {
    return new Promise((resolve, reject) => {
        if (!fs.existsSync(filePath)) {
            return reject(new Error('File does not exist'));
        }

        const manifest = loadManifest();
        const fileName = path.basename(filePath);
        const fileStats = fs.statSync(filePath);
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        const backupFileName = `${fileName}.${timestamp}.bak`;
        const backupPath = path.join(getBackupDir(), backupFileName);

        // Copy file to backup directory
        fs.copyFile(filePath, backupPath, (err) => {
            if (err) {
                return reject(err);
            }

            // Add to manifest
            const backupEntry = {
                originalPath: filePath,
                backupPath,
                fileName,
                backupFileName,
                timestamp: new Date().toISOString(),
                size: fileStats.size
            };

            // Check if we already have backups for this file
            const existingBackups = manifest.backups.filter(b => b.originalPath === filePath);
            
            // If we have too many versions, remove the oldest
            if (existingBackups.length >= MAX_VERSIONS) {
                const oldestBackup = existingBackups.sort((a, b) => 
                    new Date(a.timestamp) - new Date(b.timestamp)
                )[0];
                
                try {
                    if (fs.existsSync(oldestBackup.backupPath)) {
                        fs.unlinkSync(oldestBackup.backupPath);
                    }
                    manifest.backups = manifest.backups.filter(b => b.id !== oldestBackup.id);
                } catch (cleanupErr) {
                    console.error('[BACKUP] Failed to remove old backup:', cleanupErr.message);
                }
            }

            backupEntry.id = Date.now().toString(36) + Math.random().toString(36).substr(2);
            manifest.backups.push(backupEntry);
            saveManifest(manifest);

            console.log(`[BACKUP] Created backup: ${backupFileName}`);
            resolve(backupEntry);
        });
    });
}

function restoreBackup(backupId) {
    return new Promise((resolve, reject) => {
        const manifest = loadManifest();
        const backup = manifest.backups.find(b => b.id === backupId);

        if (!backup) {
            return reject(new Error('Backup not found'));
        }

        if (!fs.existsSync(backup.backupPath)) {
            return reject(new Error('Backup file missing'));
        }

        // Create backup of current file before restoring
        if (fs.existsSync(backup.originalPath)) {
            createBackup(backup.originalPath)
                .then(() => {
                    // Restore the backup
                    fs.copyFile(backup.backupPath, backup.originalPath, (err) => {
                        if (err) {
                            return reject(err);
                        }
                        console.log(`[BACKUP] Restored: ${backup.fileName}`);
                        resolve(backup);
                    });
                })
                .catch(err => {
                    console.error('[BACKUP] Failed to backup current file:', err.message);
                    // Try to restore anyway
                    fs.copyFile(backup.backupPath, backup.originalPath, (err) => {
                        if (err) {
                            return reject(err);
                        }
                        resolve(backup);
                    });
                });
        } else {
            // Original file doesn't exist, just restore
            fs.copyFile(backup.backupPath, backup.originalPath, (err) => {
                if (err) {
                    return reject(err);
                }
                console.log(`[BACKUP] Restored: ${backup.fileName}`);
                resolve(backup);
            });
        }
    });
}

function getBackupsForFile(filePath) {
    const manifest = loadManifest();
    return manifest.backups
        .filter(b => b.originalPath === filePath)
        .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
}

function getAllBackups() {
    const manifest = loadManifest();
    return manifest.backups.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
}

function deleteBackup(backupId) {
    return new Promise((resolve, reject) => {
        const manifest = loadManifest();
        const backupIndex = manifest.backups.findIndex(b => b.id === backupId);

        if (backupIndex === -1) {
            return reject(new Error('Backup not found'));
        }

        const backup = manifest.backups[backupIndex];

        if (fs.existsSync(backup.backupPath)) {
            fs.unlinkSync(backup.backupPath);
        }

        manifest.backups.splice(backupIndex, 1);
        saveManifest(manifest);

        console.log(`[BACKUP] Deleted backup: ${backup.backupFileName}`);
        resolve(backup);
    });
}

function cleanOldBackups() {
    const manifest = loadManifest();
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - RETENTION_DAYS);

    let deletedCount = 0;

    manifest.backups = manifest.backups.filter(backup => {
        const backupDate = new Date(backup.timestamp);
        if (backupDate < cutoffDate) {
            try {
                if (fs.existsSync(backup.backupPath)) {
                    fs.unlinkSync(backup.backupPath);
                }
                deletedCount++;
                return false;
            } catch (err) {
                console.error(`[BACKUP] Failed to delete old backup: ${backup.backupFileName}`);
                return true; // Keep in manifest if deletion failed
            }
        }
        return true;
    });

    saveManifest(manifest);
    console.log(`[BACKUP] Cleaned up ${deletedCount} old backups`);
    
    return { deletedCount, remainingCount: manifest.backups.length };
}

function getBackupStats() {
    const manifest = loadManifest();
    const totalSize = manifest.backups.reduce((sum, backup) => sum + backup.size, 0);
    const backupDirectory = getBackupDir();
    
    return {
        totalBackups: manifest.backups.length,
        totalSize: totalSize,
        totalSizeMB: (totalSize / (1024 * 1024)).toFixed(2),
        backupDirectory,
        defaultBackupDirectory: DEFAULT_BACKUP_DIR,
        fallbackBackupDirectory: FALLBACK_BACKUP_DIR,
        usingFallbackDirectory: backupDirectory === FALLBACK_BACKUP_DIR,
        storageWarning: backupStorageWarning,
        retentionDays: RETENTION_DAYS,
        maxVersions: MAX_VERSIONS
    };
}

// Auto-backup before file edit
function backupBeforeEdit(filePath) {
    if (!fs.existsSync(filePath)) {
        return Promise.resolve(null); // No backup needed if file doesn't exist
    }
    
    return createBackup(filePath);
}

module.exports = {
    createBackup,
    restoreBackup,
    getBackupsForFile,
    getAllBackups,
    deleteBackup,
    cleanOldBackups,
    getBackupStats,
    backupBeforeEdit
};
