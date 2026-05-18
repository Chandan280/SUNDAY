// Tool Registry - Central registry of all available Sunday tools
// Each tool has: name, description, permissionLevel (safe, ask-first, dangerous)

const tools = {
    // File Operations
    'file': {
        name: 'File Operations',
        description: 'General file operations (read, write, edit)',
        permissionLevel: 'safe',
        category: 'file'
    },
    'mac': {
        name: 'Mac Control',
        description: 'Core macOS application and system control operations',
        permissionLevel: 'safe',
        category: 'mac'
    },
    'browser': {
        name: 'Browser Control',
        description: 'Browser open, close, and navigation operations',
        permissionLevel: 'safe',
        category: 'browser'
    },
    'terminal': {
        name: 'Terminal Execution',
        description: 'Structured shell command execution through ToolManager',
        permissionLevel: 'ask-first',
        category: 'terminal'
    },
    'search': {
        name: 'Search Operations',
        description: 'Local Spotlight and file search operations',
        permissionLevel: 'safe',
        category: 'search'
    },
    'open_file': {
        name: 'Open File',
        description: 'Open a file by name using Spotlight',
        permissionLevel: 'safe',
        category: 'file'
    },
    'open_folder': {
        name: 'Open Folder',
        description: 'Open a folder by name using Spotlight',
        permissionLevel: 'safe',
        category: 'file'
    },
    'close_file': {
        name: 'Close File',
        description: 'Close a file window by keyword',
        permissionLevel: 'safe',
        category: 'file'
    },
    'close_folder': {
        name: 'Close Folder',
        description: 'Close a folder window by keyword',
        permissionLevel: 'safe',
        category: 'file'
    },
    'create_folder': {
        name: 'Create Folder',
        description: 'Create a new folder in workspace',
        permissionLevel: 'safe',
        category: 'file'
    },
    'create_note': {
        name: 'Create Note',
        description: 'Create a new note file',
        permissionLevel: 'safe',
        category: 'file'
    },
    'delete_note': {
        name: 'Delete Note',
        description: 'Move a note to trash (moves to Trash, not permanent delete)',
        permissionLevel: 'ask-first',
        category: 'file'
    },
    'edit_file': {
        name: 'Edit File',
        description: 'Edit an existing file content',
        permissionLevel: 'ask-first',
        category: 'file'
    },
    'rename_file': {
        name: 'Rename File',
        description: 'Rename a file',
        permissionLevel: 'ask-first',
        category: 'file'
    },
    'move_file': {
        name: 'Move File',
        description: 'Move a file to different location',
        permissionLevel: 'ask-first',
        category: 'file'
    },

    // Application Control
    'open_app': {
        name: 'Open Application',
        description: 'Open a macOS application',
        permissionLevel: 'safe',
        category: 'app'
    },
    'close_app': {
        name: 'Close Application',
        description: 'Quit a macOS application',
        permissionLevel: 'ask-first',
        category: 'app'
    },
    'open_url': {
        name: 'Open URL',
        description: 'Open a website URL in browser',
        permissionLevel: 'safe',
        category: 'app'
    },

    // Terminal/Shell Operations
    'run_terminal': {
        name: 'Run Terminal Command',
        description: 'Execute a shell command',
        permissionLevel: 'ask-first',
        category: 'terminal'
    },
    'install_package': {
        name: 'Install Package',
        description: 'Install a package (npm, pip, brew, etc.)',
        permissionLevel: 'dangerous',
        category: 'terminal'
    },
    'start_dev_server': {
        name: 'Start Dev Server',
        description: 'Start a development server',
        permissionLevel: 'ask-first',
        category: 'terminal'
    },
    'stop_dev_server': {
        name: 'Stop Dev Server',
        description: 'Stop a development server',
        permissionLevel: 'ask-first',
        category: 'terminal'
    },
    'run_tests': {
        name: 'Run Tests',
        description: 'Execute test suite',
        permissionLevel: 'safe',
        category: 'terminal'
    },

    // Communication (Always requires confirmation)
    'send_imessage': {
        name: 'Send iMessage',
        description: 'Send an iMessage',
        permissionLevel: 'dangerous',
        category: 'communication'
    },
    'send_email': {
        name: 'Send Email',
        description: 'Send an email',
        permissionLevel: 'dangerous',
        category: 'communication'
    },
    'create_reminder': {
        name: 'Create Reminder',
        description: 'Create a reminder in Reminders app',
        permissionLevel: 'ask-first',
        category: 'communication'
    },
    'create_calendar_event': {
        name: 'Create Calendar Event',
        description: 'Create a calendar event',
        permissionLevel: 'ask-first',
        category: 'communication'
    },

    // System Operations
    'take_screenshot': {
        name: 'Take Screenshot',
        description: 'Capture screen',
        permissionLevel: 'safe',
        category: 'system'
    },
    'screen_capture': {
        name: 'Screen Capture',
        description: 'Capture screen using AppleScript',
        permissionLevel: 'safe',
        category: 'system'
    },
    'screen_ocr': {
        name: 'Screen OCR',
        description: 'Read text from screen using OCR/accessibility',
        permissionLevel: 'safe',
        category: 'system'
    },
    'window_info': {
        name: 'Window Info',
        description: 'Get information about active window',
        permissionLevel: 'safe',
        category: 'system'
    },
    'browser_automation': {
        name: 'Browser Automation',
        description: 'Automate web browser using Playwright',
        permissionLevel: 'ask-first',
        category: 'system'
    },
    'browser_control': {
        name: 'Browser Control',
        description: 'Control browser app using AppleScript',
        permissionLevel: 'safe',
        category: 'system'
    },
    'voice_transcribe': {
        name: 'Voice Transcription',
        description: 'Transcribe audio using Whisper.cpp',
        permissionLevel: 'safe',
        category: 'system'
    },
    'voice_speak': {
        name: 'Voice Synthesis',
        description: 'Speak text using macOS TTS',
        permissionLevel: 'safe',
        category: 'system'
    },
    'window_list': {
        name: 'Window List',
        description: 'List all open windows',
        permissionLevel: 'safe',
        category: 'system'
    },
    'read_clipboard': {
        name: 'Read Clipboard',
        description: 'Read clipboard contents',
        permissionLevel: 'safe',
        category: 'system'
    },
    'write_clipboard': {
        name: 'Write Clipboard',
        description: 'Write to clipboard',
        permissionLevel: 'safe',
        category: 'system'
    },
    'send_notification': {
        name: 'Send Notification',
        description: 'Send a system notification',
        permissionLevel: 'safe',
        category: 'system'
    },

    // AI/Brain Operations
    'ask_brain': {
        name: 'Ask Brain',
        description: 'Query the AI brain',
        permissionLevel: 'safe',
        category: 'ai'
    },
    'search_web': {
        name: 'Search Web',
        description: 'Search the internet using DuckDuckGo (free, no API key)',
        permissionLevel: 'safe',
        category: 'ai'
    },
    'math_calculation': {
        name: 'Math Calculation',
        description: 'Perform mathematical calculations using SymPy (Python)',
        permissionLevel: 'safe',
        category: 'ai'
    },
    'math_solve': {
        name: 'Solve Math Expression',
        description: 'Solve mathematical expressions with step-by-step explanations',
        permissionLevel: 'safe',
        category: 'ai'
    },
    'math_equation': {
        name: 'Solve Equation',
        description: 'Solve equations for variables',
        permissionLevel: 'safe',
        category: 'ai'
    },

    // Memory Operations
    'learn_fact': {
        name: 'Learn Fact',
        description: 'Learn a new fact about user',
        permissionLevel: 'safe',
        category: 'memory'
    },
    'save_routine': {
        name: 'Save Routine',
        description: 'Save a routine/macro',
        permissionLevel: 'safe',
        category: 'memory'
    },
    'run_routine': {
        name: 'Run Routine',
        description: 'Execute a saved routine',
        permissionLevel: 'ask-first',
        category: 'memory'
    },

    // Project Operations
    'create_project': {
        name: 'Create Project',
        description: 'Create a new project structure',
        permissionLevel: 'safe',
        category: 'project'
    },
    'read_code': {
        name: 'Read Code',
        description: 'Read and analyze code files',
        permissionLevel: 'safe',
        category: 'project'
    },
    'edit_code': {
        name: 'Edit Code',
        description: 'Edit code files',
        permissionLevel: 'ask-first',
        category: 'project'
    },
    'run_build': {
        name: 'Run Build',
        description: 'Build a project',
        permissionLevel: 'ask-first',
        category: 'project'
    }
};

function getTool(toolName) {
    return tools[toolName] || null;
}

function getAllTools() {
    return tools;
}

function getToolsByCategory(category) {
    return Object.entries(tools)
        .filter(([_, tool]) => tool.category === category)
        .reduce((acc, [key, tool]) => {
            acc[key] = tool;
            return acc;
        }, {});
}

function getToolsByPermissionLevel(permissionLevel) {
    return Object.entries(tools)
        .filter(([_, tool]) => tool.permissionLevel === permissionLevel)
        .reduce((acc, [key, tool]) => {
            acc[key] = tool;
            return acc;
        }, {});
}

function checkPermission(toolName, userApproved = false) {
    const tool = getTool(toolName);
    if (!tool) {
        return { allowed: false, reason: 'Tool not found' };
    }

    switch (tool.permissionLevel) {
        case 'safe':
            return { allowed: true, requiresConfirmation: false };
        case 'ask-first':
            if (userApproved) {
                return { allowed: true, requiresConfirmation: false };
            }
            return { allowed: false, requiresConfirmation: true, reason: 'Requires user confirmation' };
        case 'dangerous':
            if (userApproved) {
                return { allowed: true, requiresConfirmation: false };
            }
            return { allowed: false, requiresConfirmation: true, reason: 'Dangerous operation requires explicit approval' };
        default:
            return { allowed: false, reason: 'Unknown permission level' };
    }
}

function registerTool(toolName, toolConfig) {
    if (tools[toolName]) {
        throw new Error(`Tool ${toolName} already registered`);
    }
    
    if (!['safe', 'ask-first', 'dangerous'].includes(toolConfig.permissionLevel)) {
        throw new Error(`Invalid permission level: ${toolConfig.permissionLevel}`);
    }
    
    tools[toolName] = {
        name: toolConfig.name || toolName,
        description: toolConfig.description || '',
        permissionLevel: toolConfig.permissionLevel,
        category: toolConfig.category || 'other'
    };
    
    return tools[toolName];
}

module.exports = {
    getTool,
    getAllTools,
    getToolsByCategory,
    getToolsByPermissionLevel,
    checkPermission,
    registerTool
};
