// File Tool - File operations with safety and backup
const fs = require('fs');
const path = require('path');
const backupSystem = require('../core/backupSystem');
const actionLogger = require('../logs/actionLogger');

async function readFile(filePath) {
    actionLogger.logAction('file_read', { filePath }, 'pending');
    
    try {
        const content = fs.readFileSync(filePath, 'utf8');
        actionLogger.logAction('file_read', { filePath }, 'success');
        return { success: true, content, path: filePath };
    } catch (error) {
        actionLogger.logError(error, { filePath });
        return { success: false, error: error.message };
    }
}

async function writeFile(filePath, content, autoBackup = true) {
    actionLogger.logAction('file_write', { filePath, autoBackup }, 'pending');
    
    try {
        // Auto-backup before writing
        if (autoBackup && fs.existsSync(filePath)) {
            await backupSystem.backupBeforeEdit(filePath);
        }
        
        // Ensure directory exists
        const dir = path.dirname(filePath);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        
        fs.writeFileSync(filePath, content, 'utf8');
        actionLogger.logAction('file_write', { filePath }, 'success');
        return { success: true, path: filePath };
    } catch (error) {
        actionLogger.logError(error, { filePath });
        return { success: false, error: error.message };
    }
}

async function editFile(filePath, oldContent, newContent, autoBackup = true) {
    actionLogger.logAction('file_edit', { filePath, autoBackup }, 'pending');
    
    try {
        // Auto-backup before editing
        if (autoBackup && fs.existsSync(filePath)) {
            await backupSystem.backupBeforeEdit(filePath);
        }
        
        const content = fs.readFileSync(filePath, 'utf8');
        if (!content.includes(oldContent)) {
            throw new Error('Old content not found in file');
        }
        
        const newFileContent = content.replace(oldContent, newContent);
        fs.writeFileSync(filePath, newFileContent, 'utf8');
        
        actionLogger.logAction('file_edit', { filePath }, 'success');
        return { success: true, path: filePath };
    } catch (error) {
        actionLogger.logError(error, { filePath });
        return { success: false, error: error.message };
    }
}

async function deleteFile(filePath, moveToTrash = true) {
    actionLogger.logAction('file_delete', { filePath, moveToTrash }, 'pending');
    
    try {
        if (!fs.existsSync(filePath)) {
            return { success: false, error: 'File does not exist' };
        }
        
        if (moveToTrash) {
            // Move to Trash instead of permanent delete
            const trashPath = path.join(process.env.HOME, '.Trash', path.basename(filePath));
            fs.renameSync(filePath, trashPath);
        } else {
            fs.unlinkSync(filePath);
        }
        
        actionLogger.logAction('file_delete', { filePath }, 'success');
        return { success: true, path: filePath };
    } catch (error) {
        actionLogger.logError(error, { filePath });
        return { success: false, error: error.message };
    }
}

async function createDirectory(dirPath) {
    actionLogger.logAction('directory_create', { dirPath }, 'pending');
    
    try {
        if (!fs.existsSync(dirPath)) {
            fs.mkdirSync(dirPath, { recursive: true });
        }
        actionLogger.logAction('directory_create', { dirPath }, 'success');
        return { success: true, path: dirPath };
    } catch (error) {
        actionLogger.logError(error, { dirPath });
        return { success: false, error: error.message };
    }
}

async function listDirectory(dirPath) {
    actionLogger.logAction('directory_list', { dirPath }, 'pending');
    
    try {
        const items = fs.readdirSync(dirPath, { withFileTypes: true });
        const result = items.map(item => ({
            name: item.name,
            type: item.isDirectory() ? 'directory' : 'file',
            path: path.join(dirPath, item.name)
        }));
        
        actionLogger.logAction('directory_list', { dirPath, count: result.length }, 'success');
        return { success: true, items: result };
    } catch (error) {
        actionLogger.logError(error, { dirPath });
        return { success: false, error: error.message };
    }
}

module.exports = {
    readFile,
    writeFile,
    editFile,
    deleteFile,
    createDirectory,
    listDirectory
};
