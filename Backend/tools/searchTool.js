// Search Tool - Spotlight and file search
const { exec } = require('child_process');
const actionLogger = require('../logs/actionLogger');

async function spotlightSearch(query, limit = 20) {
    actionLogger.logAction('spotlight_search', { query, limit }, 'pending');
    
    return new Promise((resolve) => {
        exec(`mdfind "${query}" -limit ${limit}`, (error, stdout, stderr) => {
            if (error) {
                actionLogger.logError(error, { query });
                resolve({
                    success: false,
                    error: error.message
                });
            } else {
                const results = stdout.trim().split('\n').filter(line => line);
                actionLogger.logAction('spotlight_search', { query, count: results.length }, 'success');
                resolve({
                    success: true,
                    results,
                    count: results.length
                });
            }
        });
    });
}

async function fileSearch(directory, pattern, recursive = true) {
    actionLogger.logAction('file_search', { directory, pattern, recursive }, 'pending');
    
    const flag = recursive ? '-r' : '';
    return new Promise((resolve) => {
        exec(`grep ${flag} -l "${pattern}" "${directory}" 2>/dev/null`, (error, stdout, stderr) => {
            if (error && error.code !== 1) {
                actionLogger.logError(error, { directory, pattern });
                resolve({
                    success: false,
                    error: error.message
                });
            } else {
                const results = stdout.trim().split('\n').filter(line => line);
                actionLogger.logAction('file_search', { directory, pattern, count: results.length }, 'success');
                resolve({
                    success: true,
                    results,
                    count: results.length
                });
            }
        });
    });
}

async function findByName(directory, name) {
    actionLogger.logAction('find_by_name', { directory, name }, 'pending');
    
    return new Promise((resolve) => {
        exec(`find "${directory}" -name "${name}" 2>/dev/null`, (error, stdout, stderr) => {
            if (error && error.code !== 1) {
                actionLogger.logError(error, { directory, name });
                resolve({
                    success: false,
                    error: error.message
                });
            } else {
                const results = stdout.trim().split('\n').filter(line => line);
                actionLogger.logAction('find_by_name', { directory, name, count: results.length }, 'success');
                resolve({
                    success: true,
                    results,
                    count: results.length
                });
            }
        });
    });
}

module.exports = {
    spotlightSearch,
    fileSearch,
    findByName
};
