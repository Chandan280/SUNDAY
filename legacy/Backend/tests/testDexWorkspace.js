const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dexAgent = require('../agents/dex');
const unifiedAI = require('../core/unifiedAI');

function makeTempDir(prefix) {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function validateGeneratedFile(filePath, language) {
    if (language === 'javascript') {
        execFileSync('node', ['--check', filePath], { stdio: 'pipe' });
        return;
    }

    if (language === 'python') {
        execFileSync('python3', ['-m', 'py_compile', filePath], { stdio: 'pipe' });
        return;
    }

    if (language === 'java') {
        execFileSync('javac', [filePath], { stdio: 'pipe' });
    }
}

async function testDexSavesGeneratedCodeToWorkspace() {
    const originalGenerateResponse = unifiedAI.generateResponse;
    const originalWorkspaceDir = process.env.SUNDAY_WORKSPACE_DIR;
    const tempWorkspace = makeTempDir('sunday-dex-workspace-');

    try {
        process.env.SUNDAY_WORKSPACE_DIR = tempWorkspace;
        let usedModel = null;

        unifiedAI.generateResponse = async (model) => {
            usedModel = model;
            return {
                success: true,
                response: 'def normalize_email(value):\n    return value.strip().lower()\n'
            };
        };

        const result = await dexAgent.process('Write a python utility to normalize email addresses', {
            preferredModel: 'qwen2.5-coder:7b',
            route: {
                fallbackModel: 'gemma3:4b'
            }
        });

        assert.strictEqual(result.success, true, 'Dex should succeed for code artifact requests');
        assert.strictEqual(usedModel, 'gemma3:4b', 'Simple code artifacts should use the fast fallback model');
        assert.ok(result.savedFile, 'Dex should include saved file metadata');
        assert.ok(result.savedFile.path.endsWith('.py'), 'Python requests should save as .py');
        assert.ok(fs.existsSync(result.savedFile.path), 'Generated code file should be written to disk');
        assert.match(fs.readFileSync(result.savedFile.path, 'utf8'), /def normalize_email/);
        assert.match(result.response, /Sunday Workspace|sunday-dex-workspace/i);
    } finally {
        unifiedAI.generateResponse = originalGenerateResponse;
        if (originalWorkspaceDir === undefined) {
            delete process.env.SUNDAY_WORKSPACE_DIR;
        } else {
            process.env.SUNDAY_WORKSPACE_DIR = originalWorkspaceDir;
        }
    }
}

async function testDexRespectsExplicitFilename() {
    const originalGenerateResponse = unifiedAI.generateResponse;
    const originalWorkspaceDir = process.env.SUNDAY_WORKSPACE_DIR;
    const tempWorkspace = makeTempDir('sunday-dex-explicit-');

    try {
        process.env.SUNDAY_WORKSPACE_DIR = tempWorkspace;

        unifiedAI.generateResponse = async () => ({
            success: true,
            response: 'export const Dashboard = () => <div>Dashboard</div>;\n'
        });

        const result = await dexAgent.process('Create a React component named dashboard.tsx', {
            preferredModel: 'qwen2.5-coder:7b',
            route: {
                fallbackModel: 'gemma3:4b'
            }
        });

        assert.strictEqual(result.success, true, 'Dex should save explicit filenames');
        assert.ok(result.savedFile.path.endsWith('dashboard.tsx'), 'Explicit filenames should be preserved');
        assert.strictEqual(result.savedFile.language, 'tsx', 'Explicit .tsx filenames should infer tsx language');
        assert.ok(fs.existsSync(result.savedFile.path), 'Explicit target file should exist');
    } finally {
        unifiedAI.generateResponse = originalGenerateResponse;
        if (originalWorkspaceDir === undefined) {
            delete process.env.SUNDAY_WORKSPACE_DIR;
        } else {
            process.env.SUNDAY_WORKSPACE_DIR = originalWorkspaceDir;
        }
    }
}

async function testDexUsesInstantTemplatesForCommonArtifacts() {
    const originalGenerateResponse = unifiedAI.generateResponse;
    const originalWorkspaceDir = process.env.SUNDAY_WORKSPACE_DIR;
    const tempWorkspace = makeTempDir('sunday-dex-templates-');

    try {
        process.env.SUNDAY_WORKSPACE_DIR = tempWorkspace;
        let generateCalls = 0;

        unifiedAI.generateResponse = async () => {
            generateCalls += 1;
            return {
                success: true,
                response: 'this should not be used'
            };
        };

        const calculator = await dexAgent.process('Create a calculator in javascript and save it', {
            preferredModel: 'qwen2.5-coder:7b',
            route: {
                fallbackModel: 'gemma3:4b'
            }
        });

        const exceptionHandling = await dexAgent.process('Create exception handling code in java and save it', {
            preferredModel: 'qwen2.5-coder:7b',
            route: {
                fallbackModel: 'gemma3:4b'
            }
        });

        const librarySystem = await dexAgent.process('Create a library management system in java and save it', {
            preferredModel: 'qwen2.5-coder:7b',
            route: {
                fallbackModel: 'gemma3:4b'
            }
        });

        const mergeIntervals = await dexAgent.process('Write a python function to merge overlapping intervals and save it', {
            preferredModel: 'qwen2.5-coder:7b',
            route: {
                fallbackModel: 'gemma3:4b'
            }
        });

        const binarySearchTree = await dexAgent.process('Create a binary search tree implementation in javascript and save it', {
            preferredModel: 'qwen2.5-coder:7b',
            route: {
                fallbackModel: 'gemma3:4b'
            }
        });

        const linkedList = await dexAgent.process('Create a linked list in python and save it', {
            preferredModel: 'qwen2.5-coder:7b',
            route: {
                fallbackModel: 'gemma3:4b'
            }
        });

        const stackQueue = await dexAgent.process('Create stack and queue implementation in java and save it', {
            preferredModel: 'qwen2.5-coder:7b',
            route: {
                fallbackModel: 'gemma3:4b'
            }
        });

        const restApi = await dexAgent.process('Create a REST API in javascript and save it', {
            preferredModel: 'qwen2.5-coder:7b',
            route: {
                fallbackModel: 'gemma3:4b'
            }
        });

        const loginSystem = await dexAgent.process('Create a login system in python and save it', {
            preferredModel: 'qwen2.5-coder:7b',
            route: {
                fallbackModel: 'gemma3:4b'
            }
        });

        const crudApp = await dexAgent.process('Create a CRUD app in java and save it', {
            preferredModel: 'qwen2.5-coder:7b',
            route: {
                fallbackModel: 'gemma3:4b'
            }
        });

        assert.strictEqual(generateCalls, 0, 'Instant templates should skip model generation for covered artifacts');
        assert.strictEqual(calculator.model, 'instant-template');
        assert.strictEqual(exceptionHandling.model, 'instant-template');
        assert.strictEqual(librarySystem.model, 'instant-template');
        assert.strictEqual(mergeIntervals.model, 'instant-template');
        assert.strictEqual(binarySearchTree.model, 'instant-template');
        assert.strictEqual(linkedList.model, 'instant-template');
        assert.strictEqual(stackQueue.model, 'instant-template');
        assert.strictEqual(restApi.model, 'instant-template');
        assert.strictEqual(loginSystem.model, 'instant-template');
        assert.strictEqual(crudApp.model, 'instant-template');
        assert.match(fs.readFileSync(calculator.savedFile.path, 'utf8'), /class Calculator/);
        assert.match(fs.readFileSync(exceptionHandling.savedFile.path, 'utf8'), /class InvalidAgeException|class InvalidAgeError/);
        assert.match(fs.readFileSync(librarySystem.savedFile.path, 'utf8'), /LibraryManagementSystem/);
        assert.match(fs.readFileSync(mergeIntervals.savedFile.path, 'utf8'), /merge_intervals|mergeIntervals/);
        assert.match(fs.readFileSync(binarySearchTree.savedFile.path, 'utf8'), /BinarySearchTree/);
        assert.match(fs.readFileSync(linkedList.savedFile.path, 'utf8'), /LinkedList/);
        assert.match(fs.readFileSync(stackQueue.savedFile.path, 'utf8'), /Stack|Queue/);
        assert.match(fs.readFileSync(restApi.savedFile.path, 'utf8'), /REST API server|createServer|HTTPServer|HttpServer/);
        assert.match(fs.readFileSync(loginSystem.savedFile.path, 'utf8'), /LoginSystem/);
        assert.match(fs.readFileSync(crudApp.savedFile.path, 'utf8'), /CrudApp/);
    } finally {
        unifiedAI.generateResponse = originalGenerateResponse;
        if (originalWorkspaceDir === undefined) {
            delete process.env.SUNDAY_WORKSPACE_DIR;
        } else {
            process.env.SUNDAY_WORKSPACE_DIR = originalWorkspaceDir;
        }
    }
}

async function testDexRepairsInvalidGeneratedArtifactsBeforeSaving() {
    const originalGenerateResponse = unifiedAI.generateResponse;
    const originalWorkspaceDir = process.env.SUNDAY_WORKSPACE_DIR;
    const tempWorkspace = makeTempDir('sunday-dex-repair-');

    try {
        process.env.SUNDAY_WORKSPACE_DIR = tempWorkspace;
        const calls = [];

        unifiedAI.generateResponse = async (model, prompt) => {
            calls.push({ model, prompt });

            if (calls.length === 1) {
                return {
                    success: true,
                    response: 'function formatName(name) {\n  return name.trim(\n}\n'
                };
            }

            return {
                success: true,
                response: 'function formatName(name) {\n  return name.trim();\n}\n\nconsole.log(formatName(" Sunday "));\n'
            };
        };

        const result = await dexAgent.process('Create a javascript utility to format a user name and save it', {
            preferredModel: 'qwen2.5-coder:7b',
            route: {
                fallbackModel: 'gemma3:4b'
            }
        });

        assert.strictEqual(result.success, true, 'Dex should repair invalid generated files');
        assert.strictEqual(calls.length, 2, 'Dex should make one repair attempt after validation fails');
        assert.strictEqual(result.model, 'gemma3:4b', 'The fast repair path should stay on the fast model');
        assert.strictEqual(result.validation.attempted, true, 'Dex should validate supported artifact languages');
        assert.strictEqual(result.validation.passed, true, 'Dex should save only code that passes validation');
        assert.strictEqual(result.validation.repaired, true, 'Dex should report when a repair pass was needed');
        validateGeneratedFile(result.savedFile.path, 'javascript');
        assert.match(fs.readFileSync(result.savedFile.path, 'utf8'), /trim\(\)/);
    } finally {
        unifiedAI.generateResponse = originalGenerateResponse;
        if (originalWorkspaceDir === undefined) {
            delete process.env.SUNDAY_WORKSPACE_DIR;
        } else {
            process.env.SUNDAY_WORKSPACE_DIR = originalWorkspaceDir;
        }
    }
}

function testDexComplexityRouting() {
    assert.strictEqual(
        dexAgent.classifyArtifactComplexity('Write a python function to add two numbers'),
        'simple',
        'Small utility functions should be simple'
    );

    assert.strictEqual(
        dexAgent.classifyArtifactComplexity('Create exception handling code in java'),
        'simple',
        'Short language-specific snippets should be simple'
    );

    assert.strictEqual(
        dexAgent.classifyArtifactComplexity('Create a calculator app'),
        'simple',
        'Calculator-style code artifacts should use the fast path'
    );

    assert.strictEqual(
        dexAgent.classifyArtifactComplexity('Create a library management system with database and admin panel'),
        'complex',
        'Large system requests should stay on the complex path'
    );

    assert.strictEqual(
        dexAgent.selectArtifactModel('qwen2.5-coder:7b', { route: { fallbackModel: 'gemma3:4b' } }, 'Create a calculator app'),
        'gemma3:4b',
        'Simple artifacts should use the fast fallback model'
    );

    assert.strictEqual(
        dexAgent.selectArtifactModel('qwen2.5-coder:7b', { route: { fallbackModel: 'gemma3:4b' } }, 'Create a library management system with database and admin panel'),
        'qwen2.5-coder:7b',
        'Complex artifacts should stay on the coding model'
    );

    assert.strictEqual(
        dexAgent.isCodeArtifactRequest('Create a calculator'),
        true,
        'Calculator generation prompts should be recognized as code artifacts'
    );

    assert.strictEqual(
        dexAgent.detectBlueprint('Create exception handling code in java', { language: 'java' }),
        'exception_handling',
        'Java exception handling prompts should use the instant scaffold'
    );

    assert.strictEqual(
        dexAgent.detectBlueprint('Create a library management system in java', { language: 'java' }),
        'library_management_system',
        'Library management system prompts should use the instant scaffold'
    );

    assert.strictEqual(
        dexAgent.detectBlueprint('Write a python function to merge overlapping intervals', { language: 'python' }),
        'merge_intervals',
        'Merge-interval prompts should use the instant scaffold'
    );

    assert.strictEqual(
        dexAgent.detectBlueprint('Create a binary search tree implementation in javascript', { language: 'javascript' }),
        'binary_search_tree',
        'Binary-search-tree prompts should use the instant scaffold'
    );

    assert.strictEqual(
        dexAgent.detectBlueprint('Create a linked list in python', { language: 'python' }),
        'linked_list',
        'Linked-list prompts should use the instant scaffold'
    );

    assert.strictEqual(
        dexAgent.detectBlueprint('Create stack and queue implementation in java', { language: 'java' }),
        'stack_queue',
        'Stack/queue prompts should use the instant scaffold'
    );

    assert.strictEqual(
        dexAgent.detectBlueprint('Create a REST API in javascript', { language: 'javascript' }),
        'rest_api',
        'REST API prompts should use the instant scaffold'
    );

    assert.strictEqual(
        dexAgent.detectBlueprint('Create a login system in python', { language: 'python' }),
        'login_system',
        'Login-system prompts should use the instant scaffold'
    );

    assert.strictEqual(
        dexAgent.detectBlueprint('Create a CRUD app in java', { language: 'java' }),
        'crud_app',
        'CRUD-app prompts should use the instant scaffold'
    );
}

function testJavaBlueprintFileNamesMatchPublicClasses() {
    assert.strictEqual(
        dexAgent.getBlueprintFileName('exception_handling', { language: 'java', extension: '.java' }),
        'ExceptionHandlingDemo.java'
    );
    assert.strictEqual(
        dexAgent.getBlueprintFileName('library_management_system', { language: 'java', extension: '.java' }),
        'LibraryManagementSystem.java'
    );
    assert.strictEqual(
        dexAgent.getBlueprintFileName('binary_search_tree', { language: 'java', extension: '.java' }),
        'BinarySearchTree.java'
    );
    assert.strictEqual(
        dexAgent.getBlueprintFileName('crud_app', { language: 'java', extension: '.java' }),
        'CrudApp.java'
    );
}

function testBlueprintTemplatesCompileForSupportedRuntimes() {
    const validationWorkspace = makeTempDir('sunday-dex-compile-');
    const cases = [
        { fileName: 'rest_api_server.js', code: dexAgent.buildRestApiTemplate({ language: 'javascript', extension: '.js' }), language: 'javascript' },
        { fileName: 'linked_list.py', code: dexAgent.buildLinkedListTemplate({ language: 'python', extension: '.py' }), language: 'python' },
        { fileName: 'LoginSystem.java', code: dexAgent.buildLoginSystemTemplate({ language: 'java', extension: '.java' }), language: 'java' },
        { fileName: 'CrudApp.java', code: dexAgent.buildCrudAppTemplate({ language: 'java', extension: '.java' }), language: 'java' },
        { fileName: 'RestApiServer.java', code: dexAgent.buildRestApiTemplate({ language: 'java', extension: '.java' }), language: 'java' }
    ];

    for (const item of cases) {
        const filePath = path.join(validationWorkspace, item.fileName);
        fs.writeFileSync(filePath, item.code, 'utf8');
        validateGeneratedFile(filePath, item.language);
    }
}

async function run() {
    testDexComplexityRouting();
    testJavaBlueprintFileNamesMatchPublicClasses();
    testBlueprintTemplatesCompileForSupportedRuntimes();
    await testDexSavesGeneratedCodeToWorkspace();
    await testDexRespectsExplicitFilename();
    await testDexUsesInstantTemplatesForCommonArtifacts();
    await testDexRepairsInvalidGeneratedArtifactsBeforeSaving();
    console.log('Dex workspace tests passed.');
}

run().catch((error) => {
    console.error('Dex workspace tests failed:', error);
    process.exit(1);
});
