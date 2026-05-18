// Dex Agent - Coding and development agent
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { promisify } = require('util');
const unifiedAI = require('../core/unifiedAI');
const toolManager = require('../tools/toolManager');
const actionLogger = require('../logs/actionLogger');
const contextManager = require('../core/contextManager');

const execFileAsync = promisify(execFile);

const LANGUAGE_SPECS = [
    { aliases: ['javascript', 'js', 'node', 'nodejs'], language: 'javascript', extension: '.js' },
    { aliases: ['typescript', 'ts'], language: 'typescript', extension: '.ts' },
    { aliases: ['react', 'jsx'], language: 'jsx', extension: '.jsx' },
    { aliases: ['tsx', 'react tsx'], language: 'tsx', extension: '.tsx' },
    { aliases: ['python', 'py'], language: 'python', extension: '.py' },
    { aliases: ['java'], language: 'java', extension: '.java' },
    { aliases: ['c++', 'cpp'], language: 'cpp', extension: '.cpp' },
    { aliases: ['c#', 'csharp'], language: 'csharp', extension: '.cs' },
    { aliases: ['c language', 'c'], language: 'c', extension: '.c' },
    { aliases: ['go', 'golang'], language: 'go', extension: '.go' },
    { aliases: ['rust', 'rs'], language: 'rust', extension: '.rs' },
    { aliases: ['ruby', 'rb'], language: 'ruby', extension: '.rb' },
    { aliases: ['php'], language: 'php', extension: '.php' },
    { aliases: ['swift'], language: 'swift', extension: '.swift' },
    { aliases: ['kotlin', 'kt'], language: 'kotlin', extension: '.kt' },
    { aliases: ['html'], language: 'html', extension: '.html' },
    { aliases: ['css'], language: 'css', extension: '.css' },
    { aliases: ['scss'], language: 'scss', extension: '.scss' },
    { aliases: ['json'], language: 'json', extension: '.json' },
    { aliases: ['sql'], language: 'sql', extension: '.sql' },
    { aliases: ['bash', 'shell', 'sh'], language: 'bash', extension: '.sh' },
    { aliases: ['yaml', 'yml'], language: 'yaml', extension: '.yml' },
    { aliases: ['markdown', 'md'], language: 'markdown', extension: '.md' }
];
const CODE_ARTIFACT_NOUNS = /\b(code|function|script|program|component|class|api|server|page|file|app|algorithm|snippet|calculator|system|website|game|service|module|library|manager|crud)\b/;
const COMPLEX_SYSTEM_KEYWORDS = /\b(library management system|management system|full stack|database|authentication|authorization|dashboard|admin panel|backend|microservice|architecture|compiler|interpreter|payment|websocket|socket|multi user|inventory system)\b/;
const FAST_TEMPLATE_BLUEPRINTS = {
    addFunction: 'add_function',
    reverseString: 'reverse_string',
    calculator: 'calculator',
    exceptionHandling: 'exception_handling',
    libraryManagement: 'library_management_system',
    mergeIntervals: 'merge_intervals',
    binarySearchTree: 'binary_search_tree',
    linkedList: 'linked_list',
    stackQueue: 'stack_queue',
    restApi: 'rest_api',
    loginSystem: 'login_system',
    crudApp: 'crud_app'
};

class DexAgent {
    constructor() {
        this.name = 'Dex';
        this.model = 'qwen2.5-coder:7b';
        this.contextWindow = 15;
        this.conversationHistory = [];
    }

    async process(input, context = {}) {
        actionLogger.logAction('dex_process', { inputLength: input.length }, 'pending');
        
        try {
            const runtime = context.runtime || {};
            const activeModel = context.preferredModel || this.model;
            const fastPreview = this.buildFastPreview(input);

            this.emitRuntimeProgress(runtime, fastPreview, {
                verified_start: true,
                latency_class: 'fast'
            });

            if (this.isCodeArtifactRequest(input)) {
                const artifactResult = await this.generateAndSaveArtifact(input, context, runtime, activeModel);
                actionLogger.logAction('dex_process', {
                    responseLength: artifactResult.response.length,
                    artifactPath: artifactResult.savedFile?.path || null
                }, 'success');
                return artifactResult;
            }

            this.addToHistory('user', input);
            
            const messages = this.buildMessages(input, context);
            
            const response = await unifiedAI.chatCompletion(activeModel, messages, {
                temperature: 0.3,
                num_predict: 896,
                purpose: 'core_coding',
                allowCloudFallback: false,
                localOnly: true
            });
            
            if (!response.success) {
                throw new Error(response.error || 'Failed to generate code');
            }
            
            // Handle different response structures from Ollama
            const assistantResponse = response.response || response.message?.content || response.content || '';
            this.addToHistory('assistant', assistantResponse);
            
            // Check if response contains file operations
            const operations = this.extractFileOperations(assistantResponse);
            if (operations.length > 0) {
                const results = await this.executeFileOperations(operations, runtime);
                return {
                    success: true,
                    agent: this.name,
                    response: assistantResponse,
                    operations: results,
                    model: activeModel
                };
            }
            
            actionLogger.logAction('dex_process', { responseLength: assistantResponse.length }, 'success');
            
            return {
                success: true,
                agent: this.name,
                response: assistantResponse,
                finalResponse: assistantResponse,
                fastPreview,
                verifiedStart: true,
                model: activeModel
            };
            
        } catch (error) {
            actionLogger.logError(error, { input });
            return {
                success: false,
                agent: this.name,
                error: error.message
            };
        }
    }

    getWorkspaceRoot() {
        const candidates = [
            process.env.SUNDAY_WORKSPACE_DIR,
            path.join(os.homedir(), 'Desktop', 'Sunday Workspace'),
            path.join(__dirname, '..', 'Sunday Workspace')
        ].filter(Boolean);

        for (const candidate of candidates) {
            try {
                fs.mkdirSync(candidate, { recursive: true });
                fs.accessSync(candidate, fs.constants.W_OK);
                return candidate;
            } catch (error) {
                actionLogger.logAction('dex_workspace_unavailable', {
                    workspace: candidate,
                    error: error.code || error.message
                }, 'warning');
            }
        }

        throw new Error('No writable Dex workspace available');
    }

    formatDisplayPath(filePath = '') {
        const homeDir = os.homedir();
        if (filePath.startsWith(`${homeDir}${path.sep}`)) {
            return `~/${path.relative(homeDir, filePath)}`;
        }

        return filePath;
    }

    isCodeArtifactRequest(input = '') {
        const normalized = String(input).trim().toLowerCase();
        if (!normalized) {
            return false;
        }

        if (/\b(debug|fix|explain|review|analyze|why is|why does|error|bug|refactor)\b/.test(normalized)) {
            return false;
        }

        const startsWithGenerationVerb = /^(write|create|make|generate|build)\b/.test(normalized);
        const codeSignals = CODE_ARTIFACT_NOUNS.test(normalized);
        const mentionsLanguage = LANGUAGE_SPECS.some(spec => spec.aliases.some(alias => normalized.includes(alias)));
        const mentionsCodePattern = /\b(exception handling|library management|calculator|crud|todo|rest api|linked list|stack|queue|login system|authentication system)\b/.test(normalized);
        return startsWithGenerationVerb && (codeSignals || mentionsLanguage || mentionsCodePattern);
    }

    classifyArtifactComplexity(input = '') {
        const normalized = String(input).trim().toLowerCase();
        if (!normalized) {
            return 'mid';
        }

        if (
            normalized.length > 280 ||
            COMPLEX_SYSTEM_KEYWORDS.test(normalized)
        ) {
            return 'complex';
        }

        if (
            normalized.length <= 180 &&
            !/\b(api|backend|database|authentication|full stack|compiler|architecture|websocket|socket|microservice)\b/.test(normalized)
        ) {
            return 'simple';
        }

        return 'mid';
    }

    inferLanguageSpec(input = '') {
        const normalized = String(input).toLowerCase();
        const explicitExtensionMatch = normalized.match(/\b[\w.-]+\.([a-z0-9]+)\b/);
        if (explicitExtensionMatch) {
            const explicitExtension = `.${explicitExtensionMatch[1]}`;
            const fromExtension = LANGUAGE_SPECS.find(spec => spec.extension === explicitExtension);
            if (fromExtension) {
                return fromExtension;
            }
        }

        for (const spec of LANGUAGE_SPECS) {
            if (spec.aliases.some(alias => normalized.includes(alias))) {
                return spec;
            }
        }

        if (/\breact\b/.test(normalized)) {
            return { language: 'jsx', extension: '.jsx' };
        }

        if (/\bweb\s?page|landing page\b/.test(normalized)) {
            return { language: 'html', extension: '.html' };
        }

        return { language: 'javascript', extension: '.js' };
    }

    inferFileName(input = '', languageSpec = { extension: '.js' }) {
        const explicitPatterns = [
            /\b(?:save|store)\s+(?:it\s+)?(?:as|to)\s+([^\s,]+(?:\.[a-z0-9]+)?)/i,
            /\b(?:named|called)\s+([^\s,]+(?:\.[a-z0-9]+)?)/i,
            /\bin\s+([^\s,]+(?:\.[a-z0-9]+))/i
        ];

        for (const pattern of explicitPatterns) {
            const match = input.match(pattern);
            if (match) {
                const candidate = match[1].replace(/["']/g, '').trim();
                if (candidate) {
                    return candidate.includes('.') ? candidate : `${candidate}${languageSpec.extension}`;
                }
            }
        }

        const blueprint = this.detectBlueprint(input, languageSpec);
        const blueprintFileName = this.getBlueprintFileName(blueprint, languageSpec);
        if (blueprintFileName) {
            return blueprintFileName;
        }

        const cleaned = String(input)
            .toLowerCase()
            .replace(/^(write|create|make|generate|build)\s+/i, '')
            .replace(/\b(a|an|the|simple|small|basic)\b/g, ' ')
            .replace(/\b(code|function|script|program|component|class|api|server|page|file|app|snippet)\b/g, ' ')
            .replace(/\b(in|using|with|for)\b\s+[a-z0-9+#.-]+/g, ' ')
            .replace(/[^a-z0-9]+/g, ' ')
            .trim();

        const slug = cleaned
            .split(/\s+/)
            .slice(0, 6)
            .join('_')
            .replace(/^_+|_+$/g, '') || 'generated_code';

        return `${slug}${languageSpec.extension}`;
    }

    getBlueprintFileName(blueprint = null, languageSpec = { language: 'javascript', extension: '.js' }) {
        if (!blueprint) {
            return null;
        }

        const useJavaClassName = languageSpec.language === 'java';
        const names = {
            [FAST_TEMPLATE_BLUEPRINTS.addFunction]: useJavaClassName ? 'AddNumbers.java' : `add_numbers${languageSpec.extension}`,
            [FAST_TEMPLATE_BLUEPRINTS.reverseString]: useJavaClassName ? 'ReverseString.java' : `reverse_string${languageSpec.extension}`,
            [FAST_TEMPLATE_BLUEPRINTS.calculator]: useJavaClassName ? 'Calculator.java' : `calculator${languageSpec.extension}`,
            [FAST_TEMPLATE_BLUEPRINTS.exceptionHandling]: useJavaClassName ? 'ExceptionHandlingDemo.java' : `exception_handling_demo${languageSpec.extension}`,
            [FAST_TEMPLATE_BLUEPRINTS.libraryManagement]: useJavaClassName ? 'LibraryManagementSystem.java' : `library_management_system${languageSpec.extension}`,
            [FAST_TEMPLATE_BLUEPRINTS.mergeIntervals]: useJavaClassName ? 'MergeIntervals.java' : `merge_intervals${languageSpec.extension}`,
            [FAST_TEMPLATE_BLUEPRINTS.binarySearchTree]: useJavaClassName ? 'BinarySearchTree.java' : `binary_search_tree${languageSpec.extension}`,
            [FAST_TEMPLATE_BLUEPRINTS.linkedList]: useJavaClassName ? 'LinkedListDemo.java' : `linked_list${languageSpec.extension}`,
            [FAST_TEMPLATE_BLUEPRINTS.stackQueue]: useJavaClassName ? 'StackQueueDemo.java' : `stack_queue${languageSpec.extension}`,
            [FAST_TEMPLATE_BLUEPRINTS.restApi]: useJavaClassName ? 'RestApiServer.java' : `rest_api_server${languageSpec.extension}`,
            [FAST_TEMPLATE_BLUEPRINTS.loginSystem]: useJavaClassName ? 'LoginSystem.java' : `login_system${languageSpec.extension}`,
            [FAST_TEMPLATE_BLUEPRINTS.crudApp]: useJavaClassName ? 'CrudApp.java' : `crud_app${languageSpec.extension}`
        };

        return names[blueprint] || null;
    }

    resolveArtifactPath(input = '', languageSpec = { extension: '.js' }) {
        const workspaceRoot = this.getWorkspaceRoot();
        const requestedName = this.inferFileName(input, languageSpec);
        const normalizedRelativePath = requestedName
            .replace(/^\/+/, '')
            .replace(/^~\//, '')
            .replace(/\.\.+/g, '')
            .trim();

        const absolutePath = path.isAbsolute(normalizedRelativePath)
            ? normalizedRelativePath
            : path.join(workspaceRoot, normalizedRelativePath);

        return this.ensureUniqueFilePath(absolutePath, languageSpec.extension);
    }

    ensureUniqueFilePath(filePath, extension = '') {
        if (!fs.existsSync(filePath)) {
            return filePath;
        }

        const parsed = path.parse(filePath);
        const finalExt = parsed.ext || extension;
        for (let index = 2; index < 1000; index += 1) {
            const candidate = path.join(parsed.dir, `${parsed.name}_${index}${finalExt}`);
            if (!fs.existsSync(candidate)) {
                return candidate;
            }
        }

        return path.join(parsed.dir, `${parsed.name}_${Date.now()}${finalExt}`);
    }

    buildArtifactPrompt(input, languageSpec) {
        const blueprint = this.detectBlueprint(input, languageSpec);
        const blueprintHint = blueprint === FAST_TEMPLATE_BLUEPRINTS.calculator
            ? 'Create a single-file calculator implementation with add, subtract, multiply, divide, input validation, and one short runnable example.'
            : blueprint === FAST_TEMPLATE_BLUEPRINTS.reverseString
                ? 'Create a tiny single-file reverse-string function with one short runnable example.'
            : blueprint === FAST_TEMPLATE_BLUEPRINTS.exceptionHandling
                ? 'Create a compact exception-handling example with custom exceptions or try/catch/finally where idiomatic for the language.'
                : blueprint === FAST_TEMPLATE_BLUEPRINTS.libraryManagement
                    ? 'Create a compact single-file library management system with books, members, borrow/return flows, and a short runnable demo.'
                    : blueprint === FAST_TEMPLATE_BLUEPRINTS.linkedList
                        ? 'Create a single-file linked list implementation with append, prepend, delete, find, and a runnable example.'
                        : blueprint === FAST_TEMPLATE_BLUEPRINTS.stackQueue
                            ? 'Create one file containing both stack and queue implementations with push/pop or enqueue/dequeue and a runnable example.'
                            : blueprint === FAST_TEMPLATE_BLUEPRINTS.restApi
                                ? 'Create a dependency-light single-file REST API server with in-memory items and GET/POST/PUT/DELETE routes.'
                                : blueprint === FAST_TEMPLATE_BLUEPRINTS.loginSystem
                                    ? 'Create a small single-file login system with user registration, password hashing, login, and a runnable demo.'
                                    : blueprint === FAST_TEMPLATE_BLUEPRINTS.crudApp
                                        ? 'Create a single-file CRUD app example with create, read, update, delete operations and a runnable demo.'
                    : 'Generate a compact runnable solution that matches the request exactly.';

        return `Generate one complete ${languageSpec.language} file for: ${input}
${blueprintHint}
Return only code.
No markdown.
Keep it compact and runnable.`;
    }

    getArtifactGenerationConfig(input = '') {
        const complexity = this.classifyArtifactComplexity(input);
        if (complexity === 'simple') {
            return {
                temperature: 0.1,
                num_predict: 80
            };
        }

        if (complexity === 'mid') {
            return {
                temperature: 0.15,
                num_predict: 160
            };
        }

        return {
            temperature: 0.2,
            num_predict: 280
        };
    }

    selectArtifactModel(activeModel, context = {}, input = '') {
        const complexity = this.classifyArtifactComplexity(input);
        const normalizedActiveModel = String(activeModel || '').toLowerCase();

        if (
            context.responseMode === 'coding'
            || context.modelRole === 'coding_model'
            || normalizedActiveModel.includes('coder')
            || normalizedActiveModel.includes('qwen2.5-coder')
        ) {
            return activeModel;
        }

        if ((complexity === 'simple' || complexity === 'mid') && context.route?.fallbackModel) {
            return context.route.fallbackModel;
        }

        if (complexity === 'simple') {
            return 'llama3.2:3b';
        }

        if (complexity === 'mid') {
            return 'gemma3:4b';
        }

        return activeModel;
    }

    detectBlueprint(input = '', languageSpec = { language: 'javascript' }) {
        const normalized = String(input).trim().toLowerCase();
        if (!normalized) {
            return null;
        }

        const wantsUi = /\b(ui|interface|web|html|css|react|next\.?js|frontend|page|website|screen)\b/.test(normalized);
        if (/\b(add|sum)\b/.test(normalized) && /\b(two|2)\b/.test(normalized) && /\bnumbers?\b/.test(normalized)) {
            return FAST_TEMPLATE_BLUEPRINTS.addFunction;
        }

        if (/\breverse\b/.test(normalized) && /\bstring\b/.test(normalized)) {
            return FAST_TEMPLATE_BLUEPRINTS.reverseString;
        }

        if (!wantsUi && /\bcalculator\b/.test(normalized)) {
            return FAST_TEMPLATE_BLUEPRINTS.calculator;
        }

        if (/\bexception handling\b/.test(normalized) || (languageSpec.language === 'java' && /\btry\s*catch\b/.test(normalized))) {
            return FAST_TEMPLATE_BLUEPRINTS.exceptionHandling;
        }

        if (/\blibrary management system\b/.test(normalized)) {
            return FAST_TEMPLATE_BLUEPRINTS.libraryManagement;
        }

        if (/\bmerge (overlapping )?intervals?\b/.test(normalized)) {
            return FAST_TEMPLATE_BLUEPRINTS.mergeIntervals;
        }

        if (/\bbinary search tree\b|\bbst\b/.test(normalized)) {
            return FAST_TEMPLATE_BLUEPRINTS.binarySearchTree;
        }

        if (/\blinked list\b/.test(normalized)) {
            return FAST_TEMPLATE_BLUEPRINTS.linkedList;
        }

        if (/\bstack\b|\bqueue\b/.test(normalized)) {
            return FAST_TEMPLATE_BLUEPRINTS.stackQueue;
        }

        if (/\brest api\b|\bapi server\b|\bhttp api\b/.test(normalized)) {
            return FAST_TEMPLATE_BLUEPRINTS.restApi;
        }

        if (/\blogin system\b|\bauthentication system\b|\bauth system\b/.test(normalized)) {
            return FAST_TEMPLATE_BLUEPRINTS.loginSystem;
        }

        if (/\bcrud app\b|\bcrud application\b|\bcrud system\b/.test(normalized)) {
            return FAST_TEMPLATE_BLUEPRINTS.crudApp;
        }

        return null;
    }

    supportsBlueprint(languageSpec = { language: 'javascript' }, blueprint = null) {
        const language = languageSpec.language;
        if (blueprint === FAST_TEMPLATE_BLUEPRINTS.addFunction) {
            return ['javascript', 'typescript', 'python', 'java'].includes(language);
        }

        if (blueprint === FAST_TEMPLATE_BLUEPRINTS.reverseString) {
            return ['javascript', 'typescript', 'python', 'java'].includes(language);
        }

        if (blueprint === FAST_TEMPLATE_BLUEPRINTS.calculator) {
            return ['javascript', 'typescript', 'python', 'java'].includes(language);
        }

        if (blueprint === FAST_TEMPLATE_BLUEPRINTS.exceptionHandling) {
            return ['javascript', 'typescript', 'python', 'java'].includes(language);
        }

        if (blueprint === FAST_TEMPLATE_BLUEPRINTS.libraryManagement) {
            return ['javascript', 'typescript', 'python', 'java'].includes(language);
        }

        if (blueprint === FAST_TEMPLATE_BLUEPRINTS.mergeIntervals) {
            return ['javascript', 'typescript', 'python', 'java'].includes(language);
        }

        if (blueprint === FAST_TEMPLATE_BLUEPRINTS.binarySearchTree) {
            return ['javascript', 'typescript', 'python', 'java'].includes(language);
        }

        if (blueprint === FAST_TEMPLATE_BLUEPRINTS.linkedList) {
            return ['javascript', 'typescript', 'python', 'java'].includes(language);
        }

        if (blueprint === FAST_TEMPLATE_BLUEPRINTS.stackQueue) {
            return ['javascript', 'typescript', 'python', 'java'].includes(language);
        }

        if (blueprint === FAST_TEMPLATE_BLUEPRINTS.restApi) {
            return ['javascript', 'typescript', 'python', 'java'].includes(language);
        }

        if (blueprint === FAST_TEMPLATE_BLUEPRINTS.loginSystem) {
            return ['javascript', 'typescript', 'python', 'java'].includes(language);
        }

        if (blueprint === FAST_TEMPLATE_BLUEPRINTS.crudApp) {
            return ['javascript', 'typescript', 'python', 'java'].includes(language);
        }

        return false;
    }

    buildCalculatorTemplate(languageSpec = { language: 'javascript' }) {
        switch (languageSpec.language) {
            case 'typescript':
                return `class Calculator {
  add(a: number, b: number): number { return a + b; }
  subtract(a: number, b: number): number { return a - b; }
  multiply(a: number, b: number): number { return a * b; }
  divide(a: number, b: number): number {
    if (b === 0) throw new Error('Cannot divide by zero');
    return a / b;
  }
}

const calculator = new Calculator();
console.log('12 + 8 =', calculator.add(12, 8));
console.log('12 / 3 =', calculator.divide(12, 3));
`;
            case 'python':
                return `class Calculator:
    def add(self, a, b):
        return a + b

    def subtract(self, a, b):
        return a - b

    def multiply(self, a, b):
        return a * b

    def divide(self, a, b):
        if b == 0:
            raise ValueError("Cannot divide by zero")
        return a / b


calculator = Calculator()
print("12 + 8 =", calculator.add(12, 8))
print("12 / 3 =", calculator.divide(12, 3))
`;
            case 'java':
                return `public class Calculator {
    public int add(int a, int b) { return a + b; }
    public int subtract(int a, int b) { return a - b; }
    public int multiply(int a, int b) { return a * b; }
    public double divide(double a, double b) {
        if (b == 0) {
            throw new IllegalArgumentException("Cannot divide by zero");
        }
        return a / b;
    }

    public static void main(String[] args) {
        Calculator calculator = new Calculator();
        System.out.println("12 + 8 = " + calculator.add(12, 8));
        System.out.println("12 / 3 = " + calculator.divide(12, 3));
    }
}
`;
            case 'javascript':
            default:
                return `class Calculator {
  add(a, b) { return a + b; }
  subtract(a, b) { return a - b; }
  multiply(a, b) { return a * b; }
  divide(a, b) {
    if (b === 0) throw new Error('Cannot divide by zero');
    return a / b;
  }
}

const calculator = new Calculator();
console.log('12 + 8 =', calculator.add(12, 8));
console.log('12 / 3 =', calculator.divide(12, 3));
`;
        }
    }

    buildAddFunctionTemplate(languageSpec = { language: 'javascript' }) {
        switch (languageSpec.language) {
            case 'typescript':
                return `function add(a: number, b: number): number {
  return a + b;
}

console.log(add(2, 3));
`;
            case 'python':
                return `def add(a, b):
    return a + b


print(add(2, 3))
`;
            case 'java':
                return `public class AddNumbers {
    public static int add(int a, int b) {
        return a + b;
    }

    public static void main(String[] args) {
        System.out.println(add(2, 3));
    }
}
`;
            case 'javascript':
            default:
                return `function add(a, b) {
  return a + b;
}

console.log(add(2, 3));
`;
        }
    }

    buildReverseStringTemplate(languageSpec = { language: 'javascript' }) {
        switch (languageSpec.language) {
            case 'typescript':
                return `function reverseString(value: string): string {
  return value.split('').reverse().join('');
}

console.log(reverseString('Sunday'));
`;
            case 'python':
                return `def reverse_string(value):
    return value[::-1]


print(reverse_string("Sunday"))
`;
            case 'java':
                return `public class ReverseString {
    public static String reverseString(String value) {
        return new StringBuilder(value).reverse().toString();
    }

    public static void main(String[] args) {
        System.out.println(reverseString("Sunday"));
    }
}
`;
            case 'javascript':
            default:
                return `function reverseString(value) {
  return value.split('').reverse().join('');
}

console.log(reverseString('Sunday'));
`;
        }
    }

    buildExceptionHandlingTemplate(languageSpec = { language: 'javascript' }) {
        switch (languageSpec.language) {
            case 'typescript':
                return `class InvalidAgeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidAgeError';
  }
}

function registerUser(age: number): string {
  if (age < 18) {
    throw new InvalidAgeError('User must be at least 18 years old');
  }
  return 'Registration successful';
}

try {
  console.log(registerUser(21));
  console.log(registerUser(16));
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Unexpected error');
} finally {
  console.log('Validation flow completed');
}
`;
            case 'python':
                return `class InvalidAgeError(Exception):
    pass


def register_user(age):
    if age < 18:
        raise InvalidAgeError("User must be at least 18 years old")
    return "Registration successful"


try:
    print(register_user(21))
    print(register_user(16))
except InvalidAgeError as error:
    print(error)
finally:
    print("Validation flow completed")
`;
            case 'java':
                return `class InvalidAgeException extends Exception {
    public InvalidAgeException(String message) {
        super(message);
    }
}

public class ExceptionHandlingDemo {
    public static String registerUser(int age) throws InvalidAgeException {
        if (age < 18) {
            throw new InvalidAgeException("User must be at least 18 years old");
        }
        return "Registration successful";
    }

    public static void main(String[] args) {
        try {
            System.out.println(registerUser(21));
            System.out.println(registerUser(16));
        } catch (InvalidAgeException error) {
            System.out.println(error.getMessage());
        } finally {
            System.out.println("Validation flow completed");
        }
    }
}
`;
            case 'javascript':
            default:
                return `class InvalidAgeError extends Error {
  constructor(message) {
    super(message);
    this.name = 'InvalidAgeError';
  }
}

function registerUser(age) {
  if (age < 18) {
    throw new InvalidAgeError('User must be at least 18 years old');
  }
  return 'Registration successful';
}

try {
  console.log(registerUser(21));
  console.log(registerUser(16));
} catch (error) {
  console.error(error.message);
} finally {
  console.log('Validation flow completed');
}
`;
        }
    }

    buildLibraryManagementTemplate(languageSpec = { language: 'javascript' }) {
        switch (languageSpec.language) {
            case 'typescript':
                return `type Book = { id: number; title: string; author: string; borrowedBy: number | null };
type Member = { id: number; name: string };

class LibraryManagementSystem {
  private books: Book[] = [];
  private members: Member[] = [];

  addBook(title: string, author: string): void {
    this.books.push({ id: this.books.length + 1, title, author, borrowedBy: null });
  }

  addMember(name: string): void {
    this.members.push({ id: this.members.length + 1, name });
  }

  borrowBook(bookId: number, memberId: number): void {
    const book = this.books.find(item => item.id === bookId);
    if (!book) throw new Error('Book not found');
    if (book.borrowedBy) throw new Error('Book already borrowed');
    book.borrowedBy = memberId;
  }

  returnBook(bookId: number): void {
    const book = this.books.find(item => item.id === bookId);
    if (!book) throw new Error('Book not found');
    book.borrowedBy = null;
  }

  summary(): void {
    console.log('Books:', this.books);
    console.log('Members:', this.members);
  }
}

const system = new LibraryManagementSystem();
system.addBook('Atomic Habits', 'James Clear');
system.addBook('Clean Code', 'Robert C. Martin');
system.addMember('Aarav');
system.borrowBook(1, 1);
system.summary();
system.returnBook(1);
system.summary();
`;
            case 'python':
                return `class Book:
    def __init__(self, book_id, title, author):
        self.id = book_id
        self.title = title
        self.author = author
        self.borrowed_by = None


class Member:
    def __init__(self, member_id, name):
        self.id = member_id
        self.name = name


class LibraryManagementSystem:
    def __init__(self):
        self.books = []
        self.members = []

    def add_book(self, title, author):
        self.books.append(Book(len(self.books) + 1, title, author))

    def add_member(self, name):
        self.members.append(Member(len(self.members) + 1, name))

    def borrow_book(self, book_id, member_id):
        book = next((item for item in self.books if item.id == book_id), None)
        if not book:
            raise ValueError("Book not found")
        if book.borrowed_by is not None:
            raise ValueError("Book already borrowed")
        book.borrowed_by = member_id

    def return_book(self, book_id):
        book = next((item for item in self.books if item.id == book_id), None)
        if not book:
            raise ValueError("Book not found")
        book.borrowed_by = None

    def summary(self):
        for book in self.books:
            print(book.id, book.title, book.author, "borrowed_by=", book.borrowed_by)


system = LibraryManagementSystem()
system.add_book("Atomic Habits", "James Clear")
system.add_book("Clean Code", "Robert C. Martin")
system.add_member("Aarav")
system.borrow_book(1, 1)
system.summary()
system.return_book(1)
system.summary()
`;
            case 'java':
                return `import java.util.ArrayList;
import java.util.List;

class Book {
    int id;
    String title;
    String author;
    Integer borrowedBy;

    Book(int id, String title, String author) {
        this.id = id;
        this.title = title;
        this.author = author;
        this.borrowedBy = null;
    }
}

class Member {
    int id;
    String name;

    Member(int id, String name) {
        this.id = id;
        this.name = name;
    }
}

public class LibraryManagementSystem {
    private final List<Book> books = new ArrayList<>();
    private final List<Member> members = new ArrayList<>();

    public void addBook(String title, String author) {
        books.add(new Book(books.size() + 1, title, author));
    }

    public void addMember(String name) {
        members.add(new Member(members.size() + 1, name));
    }

    public void borrowBook(int bookId, int memberId) {
        Book book = findBook(bookId);
        if (book.borrowedBy != null) {
            throw new IllegalStateException("Book already borrowed");
        }
        book.borrowedBy = memberId;
    }

    public void returnBook(int bookId) {
        Book book = findBook(bookId);
        book.borrowedBy = null;
    }

    private Book findBook(int bookId) {
        return books.stream()
            .filter(book -> book.id == bookId)
            .findFirst()
            .orElseThrow(() -> new IllegalArgumentException("Book not found"));
    }

    public void printSummary() {
        for (Book book : books) {
            System.out.println(book.id + " | " + book.title + " | " + book.author + " | borrowedBy=" + book.borrowedBy);
        }
    }

    public static void main(String[] args) {
        LibraryManagementSystem system = new LibraryManagementSystem();
        system.addBook("Atomic Habits", "James Clear");
        system.addBook("Clean Code", "Robert C. Martin");
        system.addMember("Aarav");
        system.borrowBook(1, 1);
        system.printSummary();
        system.returnBook(1);
        system.printSummary();
    }
}
`;
            case 'javascript':
            default:
                return `class LibraryManagementSystem {
  constructor() {
    this.books = [];
    this.members = [];
  }

  addBook(title, author) {
    this.books.push({ id: this.books.length + 1, title, author, borrowedBy: null });
  }

  addMember(name) {
    this.members.push({ id: this.members.length + 1, name });
  }

  borrowBook(bookId, memberId) {
    const book = this.books.find(item => item.id === bookId);
    if (!book) throw new Error('Book not found');
    if (book.borrowedBy) throw new Error('Book already borrowed');
    book.borrowedBy = memberId;
  }

  returnBook(bookId) {
    const book = this.books.find(item => item.id === bookId);
    if (!book) throw new Error('Book not found');
    book.borrowedBy = null;
  }

  summary() {
    console.log('Books:', this.books);
    console.log('Members:', this.members);
  }
}

const system = new LibraryManagementSystem();
system.addBook('Atomic Habits', 'James Clear');
system.addBook('Clean Code', 'Robert C. Martin');
system.addMember('Aarav');
system.borrowBook(1, 1);
system.summary();
system.returnBook(1);
system.summary();
`;
        }
    }

    buildMergeIntervalsTemplate(languageSpec = { language: 'javascript' }) {
        switch (languageSpec.language) {
            case 'typescript':
                return `function mergeIntervals(intervals: number[][]): number[][] {
  if (intervals.length <= 1) return intervals;
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  const merged: number[][] = [sorted[0]];

  for (let index = 1; index < sorted.length; index += 1) {
    const current = sorted[index];
    const last = merged[merged.length - 1];
    if (current[0] <= last[1]) {
      last[1] = Math.max(last[1], current[1]);
    } else {
      merged.push([...current]);
    }
  }

  return merged;
}

console.log(mergeIntervals([[1, 3], [2, 6], [8, 10], [15, 18]]));
`;
            case 'python':
                return `def merge_intervals(intervals):
    if len(intervals) <= 1:
        return intervals

    sorted_intervals = sorted(intervals, key=lambda item: item[0])
    merged = [sorted_intervals[0][:]]

    for start, end in sorted_intervals[1:]:
        last = merged[-1]
        if start <= last[1]:
            last[1] = max(last[1], end)
        else:
            merged.append([start, end])

    return merged


print(merge_intervals([[1, 3], [2, 6], [8, 10], [15, 18]]))
`;
            case 'java':
                return `import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;

public class MergeIntervals {
    public static List<int[]> mergeIntervals(List<int[]> intervals) {
        if (intervals.size() <= 1) {
            return intervals;
        }

        intervals.sort(Comparator.comparingInt(item -> item[0]));
        List<int[]> merged = new ArrayList<>();
        merged.add(intervals.get(0));

        for (int index = 1; index < intervals.size(); index++) {
            int[] current = intervals.get(index);
            int[] last = merged.get(merged.size() - 1);
            if (current[0] <= last[1]) {
                last[1] = Math.max(last[1], current[1]);
            } else {
                merged.add(current);
            }
        }

        return merged;
    }

    public static void main(String[] args) {
        List<int[]> merged = mergeIntervals(new ArrayList<>(Arrays.asList(
            new int[] {1, 3},
            new int[] {2, 6},
            new int[] {8, 10},
            new int[] {15, 18}
        )));

        for (int[] interval : merged) {
            System.out.println(Arrays.toString(interval));
        }
    }
}
`;
            case 'javascript':
            default:
                return `function mergeIntervals(intervals) {
  if (intervals.length <= 1) return intervals;
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  const merged = [sorted[0].slice()];

  for (let index = 1; index < sorted.length; index += 1) {
    const current = sorted[index];
    const last = merged[merged.length - 1];
    if (current[0] <= last[1]) {
      last[1] = Math.max(last[1], current[1]);
    } else {
      merged.push(current.slice());
    }
  }

  return merged;
}

console.log(mergeIntervals([[1, 3], [2, 6], [8, 10], [15, 18]]));
`;
        }
    }

    buildBinarySearchTreeTemplate(languageSpec = { language: 'javascript' }) {
        switch (languageSpec.language) {
            case 'typescript':
                return `class TreeNode {
  value: number;
  left: TreeNode | null = null;
  right: TreeNode | null = null;

  constructor(value: number) {
    this.value = value;
  }
}

class BinarySearchTree {
  root: TreeNode | null = null;

  insert(value: number): void {
    const node = new TreeNode(value);
    if (!this.root) {
      this.root = node;
      return;
    }

    let current: TreeNode = this.root;
    while (true) {
      if (value < current.value) {
        if (!current.left) {
          current.left = node;
          return;
        }
        current = current.left;
      } else {
        if (!current.right) {
          current.right = node;
          return;
        }
        current = current.right;
      }
    }
  }

  contains(value: number): boolean {
    let current = this.root;
    while (current) {
      if (current.value === value) return true;
      current = value < current.value ? current.left : current.right;
    }
    return false;
  }
}

const tree = new BinarySearchTree();
[10, 5, 14, 3, 7].forEach(value => tree.insert(value));
console.log(tree.contains(7));
console.log(tree.contains(12));
`;
            case 'python':
                return `class TreeNode:
    def __init__(self, value):
        self.value = value
        self.left = None
        self.right = None


class BinarySearchTree:
    def __init__(self):
        self.root = None

    def insert(self, value):
        node = TreeNode(value)
        if self.root is None:
            self.root = node
            return

        current = self.root
        while True:
            if value < current.value:
                if current.left is None:
                    current.left = node
                    return
                current = current.left
            else:
                if current.right is None:
                    current.right = node
                    return
                current = current.right

    def contains(self, value):
        current = self.root
        while current is not None:
            if current.value == value:
                return True
            current = current.left if value < current.value else current.right
        return False


tree = BinarySearchTree()
for value in [10, 5, 14, 3, 7]:
    tree.insert(value)

print(tree.contains(7))
print(tree.contains(12))
`;
            case 'java':
                return `class TreeNode {
    int value;
    TreeNode left;
    TreeNode right;

    TreeNode(int value) {
        this.value = value;
    }
}

public class BinarySearchTree {
    private TreeNode root;

    public void insert(int value) {
        TreeNode node = new TreeNode(value);
        if (root == null) {
            root = node;
            return;
        }

        TreeNode current = root;
        while (true) {
            if (value < current.value) {
                if (current.left == null) {
                    current.left = node;
                    return;
                }
                current = current.left;
            } else {
                if (current.right == null) {
                    current.right = node;
                    return;
                }
                current = current.right;
            }
        }
    }

    public boolean contains(int value) {
        TreeNode current = root;
        while (current != null) {
            if (current.value == value) {
                return true;
            }
            current = value < current.value ? current.left : current.right;
        }
        return false;
    }

    public static void main(String[] args) {
        BinarySearchTree tree = new BinarySearchTree();
        int[] values = {10, 5, 14, 3, 7};
        for (int value : values) {
            tree.insert(value);
        }
        System.out.println(tree.contains(7));
        System.out.println(tree.contains(12));
    }
}
`;
            case 'javascript':
            default:
                return `class TreeNode {
  constructor(value) {
    this.value = value;
    this.left = null;
    this.right = null;
  }
}

class BinarySearchTree {
  constructor() {
    this.root = null;
  }

  insert(value) {
    const node = new TreeNode(value);
    if (!this.root) {
      this.root = node;
      return;
    }

    let current = this.root;
    while (true) {
      if (value < current.value) {
        if (!current.left) {
          current.left = node;
          return;
        }
        current = current.left;
      } else {
        if (!current.right) {
          current.right = node;
          return;
        }
        current = current.right;
      }
    }
  }

  contains(value) {
    let current = this.root;
    while (current) {
      if (current.value === value) return true;
      current = value < current.value ? current.left : current.right;
    }
    return false;
  }
}

const tree = new BinarySearchTree();
[10, 5, 14, 3, 7].forEach(value => tree.insert(value));
console.log(tree.contains(7));
console.log(tree.contains(12));
`;
        }
    }

    buildLinkedListTemplate(languageSpec = { language: 'javascript' }) {
        switch (languageSpec.language) {
            case 'typescript':
                return `class ListNode {
  value: number;
  next: ListNode | null = null;

  constructor(value: number) {
    this.value = value;
  }
}

class LinkedList {
  head: ListNode | null = null;

  append(value: number): void {
    const node = new ListNode(value);
    if (!this.head) {
      this.head = node;
      return;
    }
    let current = this.head;
    while (current.next) current = current.next;
    current.next = node;
  }

  prepend(value: number): void {
    const node = new ListNode(value);
    node.next = this.head;
    this.head = node;
  }

  delete(value: number): boolean {
    if (!this.head) return false;
    if (this.head.value === value) {
      this.head = this.head.next;
      return true;
    }
    let current = this.head;
    while (current.next) {
      if (current.next.value === value) {
        current.next = current.next.next;
        return true;
      }
      current = current.next;
    }
    return false;
  }

  find(value: number): ListNode | null {
    let current = this.head;
    while (current) {
      if (current.value === value) return current;
      current = current.next;
    }
    return null;
  }

  toArray(): number[] {
    const values: number[] = [];
    let current = this.head;
    while (current) {
      values.push(current.value);
      current = current.next;
    }
    return values;
  }
}

const list = new LinkedList();
list.append(10);
list.append(20);
list.prepend(5);
list.delete(10);
console.log(list.toArray());
console.log(Boolean(list.find(20)));
`;
            case 'python':
                return `class ListNode:
    def __init__(self, value):
        self.value = value
        self.next = None


class LinkedList:
    def __init__(self):
        self.head = None

    def append(self, value):
        node = ListNode(value)
        if not self.head:
            self.head = node
            return
        current = self.head
        while current.next:
            current = current.next
        current.next = node

    def prepend(self, value):
        node = ListNode(value)
        node.next = self.head
        self.head = node

    def delete(self, value):
        if not self.head:
            return False
        if self.head.value == value:
            self.head = self.head.next
            return True
        current = self.head
        while current.next:
            if current.next.value == value:
                current.next = current.next.next
                return True
            current = current.next
        return False

    def find(self, value):
        current = self.head
        while current:
            if current.value == value:
                return current
            current = current.next
        return None

    def to_list(self):
        values = []
        current = self.head
        while current:
            values.append(current.value)
            current = current.next
        return values


linked_list = LinkedList()
linked_list.append(10)
linked_list.append(20)
linked_list.prepend(5)
linked_list.delete(10)
print(linked_list.to_list())
print(linked_list.find(20) is not None)
`;
            case 'java':
                return `class ListNode {
    int value;
    ListNode next;

    ListNode(int value) {
        this.value = value;
    }
}

public class LinkedListDemo {
    private ListNode head;

    public void append(int value) {
        ListNode node = new ListNode(value);
        if (head == null) {
            head = node;
            return;
        }
        ListNode current = head;
        while (current.next != null) {
            current = current.next;
        }
        current.next = node;
    }

    public void prepend(int value) {
        ListNode node = new ListNode(value);
        node.next = head;
        head = node;
    }

    public boolean delete(int value) {
        if (head == null) return false;
        if (head.value == value) {
            head = head.next;
            return true;
        }
        ListNode current = head;
        while (current.next != null) {
            if (current.next.value == value) {
                current.next = current.next.next;
                return true;
            }
            current = current.next;
        }
        return false;
    }

    public boolean find(int value) {
        ListNode current = head;
        while (current != null) {
            if (current.value == value) return true;
            current = current.next;
        }
        return false;
    }

    public String toDisplay() {
        StringBuilder builder = new StringBuilder();
        ListNode current = head;
        while (current != null) {
            builder.append(current.value).append(current.next != null ? " -> " : "");
            current = current.next;
        }
        return builder.toString();
    }

    public static void main(String[] args) {
        LinkedListDemo list = new LinkedListDemo();
        list.append(10);
        list.append(20);
        list.prepend(5);
        list.delete(10);
        System.out.println(list.toDisplay());
        System.out.println(list.find(20));
    }
}
`;
            case 'javascript':
            default:
                return `class ListNode {
  constructor(value) {
    this.value = value;
    this.next = null;
  }
}

class LinkedList {
  constructor() {
    this.head = null;
  }

  append(value) {
    const node = new ListNode(value);
    if (!this.head) {
      this.head = node;
      return;
    }
    let current = this.head;
    while (current.next) current = current.next;
    current.next = node;
  }

  prepend(value) {
    const node = new ListNode(value);
    node.next = this.head;
    this.head = node;
  }

  delete(value) {
    if (!this.head) return false;
    if (this.head.value === value) {
      this.head = this.head.next;
      return true;
    }
    let current = this.head;
    while (current.next) {
      if (current.next.value === value) {
        current.next = current.next.next;
        return true;
      }
      current = current.next;
    }
    return false;
  }

  find(value) {
    let current = this.head;
    while (current) {
      if (current.value === value) return current;
      current = current.next;
    }
    return null;
  }

  toArray() {
    const values = [];
    let current = this.head;
    while (current) {
      values.push(current.value);
      current = current.next;
    }
    return values;
  }
}

const list = new LinkedList();
list.append(10);
list.append(20);
list.prepend(5);
list.delete(10);
console.log(list.toArray());
console.log(Boolean(list.find(20)));
`;
        }
    }

    buildStackQueueTemplate(languageSpec = { language: 'javascript' }) {
        switch (languageSpec.language) {
            case 'typescript':
                return `class Stack<T> {
  private items: T[] = [];
  push(value: T): void { this.items.push(value); }
  pop(): T | undefined { return this.items.pop(); }
  peek(): T | undefined { return this.items[this.items.length - 1]; }
}

class Queue<T> {
  private items: T[] = [];
  enqueue(value: T): void { this.items.push(value); }
  dequeue(): T | undefined { return this.items.shift(); }
  peek(): T | undefined { return this.items[0]; }
}

const stack = new Stack<number>();
stack.push(10);
stack.push(20);
console.log(stack.pop(), stack.peek());

const queue = new Queue<number>();
queue.enqueue(10);
queue.enqueue(20);
console.log(queue.dequeue(), queue.peek());
`;
            case 'python':
                return `class Stack:
    def __init__(self):
        self.items = []

    def push(self, value):
        self.items.append(value)

    def pop(self):
        return self.items.pop() if self.items else None

    def peek(self):
        return self.items[-1] if self.items else None


class Queue:
    def __init__(self):
        self.items = []

    def enqueue(self, value):
        self.items.append(value)

    def dequeue(self):
        return self.items.pop(0) if self.items else None

    def peek(self):
        return self.items[0] if self.items else None


stack = Stack()
stack.push(10)
stack.push(20)
print(stack.pop(), stack.peek())

queue = Queue()
queue.enqueue(10)
queue.enqueue(20)
print(queue.dequeue(), queue.peek())
`;
            case 'java':
                return `import java.util.ArrayDeque;
import java.util.Deque;

class Stack<T> {
    private final Deque<T> items = new ArrayDeque<>();
    public void push(T value) { items.push(value); }
    public T pop() { return items.isEmpty() ? null : items.pop(); }
    public T peek() { return items.peek(); }
}

class Queue<T> {
    private final Deque<T> items = new ArrayDeque<>();
    public void enqueue(T value) { items.addLast(value); }
    public T dequeue() { return items.pollFirst(); }
    public T peek() { return items.peekFirst(); }
}

public class StackQueueDemo {
    public static void main(String[] args) {
        Stack<Integer> stack = new Stack<>();
        stack.push(10);
        stack.push(20);
        System.out.println(stack.pop() + " " + stack.peek());

        Queue<Integer> queue = new Queue<>();
        queue.enqueue(10);
        queue.enqueue(20);
        System.out.println(queue.dequeue() + " " + queue.peek());
    }
}
`;
            case 'javascript':
            default:
                return `class Stack {
  constructor() {
    this.items = [];
  }

  push(value) { this.items.push(value); }
  pop() { return this.items.pop(); }
  peek() { return this.items[this.items.length - 1]; }
}

class Queue {
  constructor() {
    this.items = [];
  }

  enqueue(value) { this.items.push(value); }
  dequeue() { return this.items.shift(); }
  peek() { return this.items[0]; }
}

const stack = new Stack();
stack.push(10);
stack.push(20);
console.log(stack.pop(), stack.peek());

const queue = new Queue();
queue.enqueue(10);
queue.enqueue(20);
console.log(queue.dequeue(), queue.peek());
`;
        }
    }

    buildRestApiTemplate(languageSpec = { language: 'javascript' }) {
        switch (languageSpec.language) {
            case 'typescript':
                return `import { createServer, IncomingMessage, ServerResponse } from 'http';

type Item = { id: number; name: string };
const items: Item[] = [{ id: 1, name: 'Notebook' }];

function sendJson(response: ServerResponse, statusCode: number, payload: unknown): void {
  response.writeHead(statusCode, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(payload));
}

function readBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise(resolve => {
    let raw = '';
    request.on('data', chunk => { raw += chunk; });
    request.on('end', () => resolve(raw ? JSON.parse(raw) : {}));
  });
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url || '/', 'http://localhost:3000');
  const match = url.pathname.match(/^\\/api\\/items\\/?(\\d+)?$/);
  if (!match) return sendJson(response, 404, { error: 'Not found' });

  const itemId = match[1] ? Number(match[1]) : null;
  if (request.method === 'GET' && itemId === null) return sendJson(response, 200, items);
  if (request.method === 'GET' && itemId !== null) {
    const item = items.find(entry => entry.id === itemId);
    return sendJson(response, item ? 200 : 404, item || { error: 'Item not found' });
  }

  const body = await readBody(request);
  if (request.method === 'POST') {
    const item = { id: items.length + 1, name: String(body.name || 'Unnamed item') };
    items.push(item);
    return sendJson(response, 201, item);
  }

  if (request.method === 'PUT' && itemId !== null) {
    const item = items.find(entry => entry.id === itemId);
    if (!item) return sendJson(response, 404, { error: 'Item not found' });
    item.name = String(body.name || item.name);
    return sendJson(response, 200, item);
  }

  if (request.method === 'DELETE' && itemId !== null) {
    const index = items.findIndex(entry => entry.id === itemId);
    if (index === -1) return sendJson(response, 404, { error: 'Item not found' });
    const [deleted] = items.splice(index, 1);
    return sendJson(response, 200, deleted);
  }

  return sendJson(response, 405, { error: 'Method not allowed' });
});

server.listen(3000, () => {
  console.log('REST API server running at http://localhost:3000/api/items');
});
`;
            case 'python':
                return `import json
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import urlparse

items = [{"id": 1, "name": "Notebook"}]


class RestApiHandler(BaseHTTPRequestHandler):
    def _send_json(self, status_code, payload):
        data = json.dumps(payload).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _match_item(self):
        parts = urlparse(self.path).path.strip("/").split("/")
        if len(parts) >= 2 and parts[0] == "api" and parts[1] == "items":
            return int(parts[2]) if len(parts) == 3 and parts[2].isdigit() else None
        return False

    def _read_body(self):
        length = int(self.headers.get("Content-Length", "0"))
        if length == 0:
            return {}
        return json.loads(self.rfile.read(length).decode("utf-8"))

    def do_GET(self):
        item_id = self._match_item()
        if item_id is False:
            return self._send_json(404, {"error": "Not found"})
        if item_id is None:
            return self._send_json(200, items)
        item = next((entry for entry in items if entry["id"] == item_id), None)
        return self._send_json(200 if item else 404, item or {"error": "Item not found"})

    def do_POST(self):
        if self._match_item() is False:
            return self._send_json(404, {"error": "Not found"})
        body = self._read_body()
        item = {"id": len(items) + 1, "name": body.get("name", "Unnamed item")}
        items.append(item)
        return self._send_json(201, item)

    def do_PUT(self):
        item_id = self._match_item()
        if item_id in (False, None):
            return self._send_json(404, {"error": "Item not found"})
        body = self._read_body()
        item = next((entry for entry in items if entry["id"] == item_id), None)
        if not item:
            return self._send_json(404, {"error": "Item not found"})
        item["name"] = body.get("name", item["name"])
        return self._send_json(200, item)

    def do_DELETE(self):
        item_id = self._match_item()
        if item_id in (False, None):
            return self._send_json(404, {"error": "Item not found"})
        index = next((i for i, entry in enumerate(items) if entry["id"] == item_id), -1)
        if index == -1:
            return self._send_json(404, {"error": "Item not found"})
        deleted = items.pop(index)
        return self._send_json(200, deleted)


if __name__ == "__main__":
    server = HTTPServer(("localhost", 3000), RestApiHandler)
    print("REST API server running at http://localhost:3000/api/items")
    server.serve_forever()
`;
            case 'java':
                return `import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpHandler;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

public class RestApiServer {
    private static final List<String> items = new ArrayList<>(List.of("{\\"id\\":1,\\"name\\":\\"Notebook\\"}"));

    public static void main(String[] args) throws IOException {
        HttpServer server = HttpServer.create(new InetSocketAddress(3000), 0);
        server.createContext("/api/items", new ItemsHandler());
        server.setExecutor(null);
        server.start();
        System.out.println("REST API server running at http://localhost:3000/api/items");
    }

    static class ItemsHandler implements HttpHandler {
        @Override
        public void handle(HttpExchange exchange) throws IOException {
            String path = exchange.getRequestURI().getPath();
            String method = exchange.getRequestMethod();
            String[] parts = path.split("/");
            Integer itemId = parts.length >= 4 ? Integer.parseInt(parts[3]) : null;

            if ("GET".equals(method) && itemId == null) {
                send(exchange, 200, "[" + String.join(",", items) + "]");
                return;
            }

            if ("GET".equals(method) && itemId != null) {
                send(exchange, 200, "{\\"id\\":" + itemId + ",\\"name\\":\\"Item " + itemId + "\\"}");
                return;
            }

            if ("POST".equals(method)) {
                String body = readBody(exchange.getRequestBody());
                String item = "{\\"id\\":" + (items.size() + 1) + ",\\"name\\":\\"" + extractName(body) + "\\"}";
                items.add(item);
                send(exchange, 201, item);
                return;
            }

            if ("PUT".equals(method) && itemId != null) {
                send(exchange, 200, "{\\"id\\":" + itemId + ",\\"name\\":\\"" + extractName(readBody(exchange.getRequestBody())) + "\\"}");
                return;
            }

            if ("DELETE".equals(method) && itemId != null) {
                send(exchange, 200, "{\\"deleted\\":" + itemId + "}");
                return;
            }

            send(exchange, 405, "{\\"error\\":\\"Method not allowed\\"}");
        }

        private String readBody(InputStream inputStream) throws IOException {
            return new String(inputStream.readAllBytes(), StandardCharsets.UTF_8);
        }

        private String extractName(String body) {
            int nameIndex = body.indexOf("name");
            if (nameIndex == -1) {
                return "Unnamed item";
            }
            int colonIndex = body.indexOf(':', nameIndex);
            if (colonIndex == -1) {
                return "Unnamed item";
            }
            return body.substring(colonIndex + 1).replaceAll("[\\\"{}]", "").trim();
        }

        private void send(HttpExchange exchange, int statusCode, String body) throws IOException {
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(statusCode, bytes.length);
            try (OutputStream outputStream = exchange.getResponseBody()) {
                outputStream.write(bytes);
            }
        }
    }
}
`;
            case 'javascript':
            default:
                return `const http = require('http');

const items = [{ id: 1, name: 'Notebook' }];

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(payload));
}

function readBody(request) {
  return new Promise(resolve => {
    let raw = '';
    request.on('data', chunk => { raw += chunk; });
    request.on('end', () => resolve(raw ? JSON.parse(raw) : {}));
  });
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost:3000');
  const match = url.pathname.match(/^\\/api\\/items\\/?(\\d+)?$/);
  if (!match) return sendJson(response, 404, { error: 'Not found' });

  const itemId = match[1] ? Number(match[1]) : null;
  if (request.method === 'GET' && itemId === null) return sendJson(response, 200, items);
  if (request.method === 'GET' && itemId !== null) {
    const item = items.find(entry => entry.id === itemId);
    return sendJson(response, item ? 200 : 404, item || { error: 'Item not found' });
  }

  const body = await readBody(request);
  if (request.method === 'POST') {
    const item = { id: items.length + 1, name: body.name || 'Unnamed item' };
    items.push(item);
    return sendJson(response, 201, item);
  }

  if (request.method === 'PUT' && itemId !== null) {
    const item = items.find(entry => entry.id === itemId);
    if (!item) return sendJson(response, 404, { error: 'Item not found' });
    item.name = body.name || item.name;
    return sendJson(response, 200, item);
  }

  if (request.method === 'DELETE' && itemId !== null) {
    const index = items.findIndex(entry => entry.id === itemId);
    if (index === -1) return sendJson(response, 404, { error: 'Item not found' });
    const [deleted] = items.splice(index, 1);
    return sendJson(response, 200, deleted);
  }

  return sendJson(response, 405, { error: 'Method not allowed' });
});

server.listen(3000, () => {
  console.log('REST API server running at http://localhost:3000/api/items');
});
`;
        }
    }

    buildLoginSystemTemplate(languageSpec = { language: 'javascript' }) {
        switch (languageSpec.language) {
            case 'typescript':
                return `import { createHash, randomUUID } from 'crypto';

type UserRecord = { username: string; passwordHash: string };

class LoginSystem {
  private users = new Map<string, UserRecord>();
  private sessions = new Map<string, string>();

  private hashPassword(password: string): string {
    return createHash('sha256').update(password).digest('hex');
  }

  register(username: string, password: string): void {
    if (this.users.has(username)) throw new Error('User already exists');
    this.users.set(username, { username, passwordHash: this.hashPassword(password) });
  }

  login(username: string, password: string): string {
    const user = this.users.get(username);
    if (!user || user.passwordHash !== this.hashPassword(password)) {
      throw new Error('Invalid credentials');
    }
    const token = randomUUID();
    this.sessions.set(token, username);
    return token;
  }

  logout(token: string): void {
    this.sessions.delete(token);
  }
}

const loginSystem = new LoginSystem();
loginSystem.register('channaaa', 'secret123');
const token = loginSystem.login('channaaa', 'secret123');
console.log('Logged in with session:', token);
loginSystem.logout(token);
console.log('Logged out successfully');
`;
            case 'python':
                return `import hashlib
import secrets


class LoginSystem:
    def __init__(self):
        self.users = {}
        self.sessions = {}

    def hash_password(self, password):
        return hashlib.sha256(password.encode("utf-8")).hexdigest()

    def register(self, username, password):
        if username in self.users:
            raise ValueError("User already exists")
        self.users[username] = self.hash_password(password)

    def login(self, username, password):
        if self.users.get(username) != self.hash_password(password):
            raise ValueError("Invalid credentials")
        token = secrets.token_hex(16)
        self.sessions[token] = username
        return token

    def logout(self, token):
        self.sessions.pop(token, None)


login_system = LoginSystem()
login_system.register("channaaa", "secret123")
session_token = login_system.login("channaaa", "secret123")
print("Logged in with session:", session_token)
login_system.logout(session_token)
print("Logged out successfully")
`;
            case 'java':
                return `import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

public class LoginSystem {
    private final Map<String, String> users = new HashMap<>();
    private final Map<String, String> sessions = new HashMap<>();

    private String hashPassword(String password) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hash = digest.digest(password.getBytes(StandardCharsets.UTF_8));
            StringBuilder builder = new StringBuilder();
            for (byte item : hash) {
                builder.append(String.format("%02x", item));
            }
            return builder.toString();
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException(error);
        }
    }

    public void register(String username, String password) {
        if (users.containsKey(username)) {
            throw new IllegalArgumentException("User already exists");
        }
        users.put(username, hashPassword(password));
    }

    public String login(String username, String password) {
        String storedHash = users.get(username);
        if (storedHash == null || !storedHash.equals(hashPassword(password))) {
            throw new IllegalArgumentException("Invalid credentials");
        }
        String token = UUID.randomUUID().toString();
        sessions.put(token, username);
        return token;
    }

    public void logout(String token) {
        sessions.remove(token);
    }

    public static void main(String[] args) {
        LoginSystem loginSystem = new LoginSystem();
        loginSystem.register("channaaa", "secret123");
        String token = loginSystem.login("channaaa", "secret123");
        System.out.println("Logged in with session: " + token);
        loginSystem.logout(token);
        System.out.println("Logged out successfully");
    }
}
`;
            case 'javascript':
            default:
                return `const crypto = require('crypto');

class LoginSystem {
  constructor() {
    this.users = new Map();
    this.sessions = new Map();
  }

  hashPassword(password) {
    return crypto.createHash('sha256').update(password).digest('hex');
  }

  register(username, password) {
    if (this.users.has(username)) throw new Error('User already exists');
    this.users.set(username, this.hashPassword(password));
  }

  login(username, password) {
    const storedHash = this.users.get(username);
    if (!storedHash || storedHash !== this.hashPassword(password)) {
      throw new Error('Invalid credentials');
    }
    const token = crypto.randomUUID();
    this.sessions.set(token, username);
    return token;
  }

  logout(token) {
    this.sessions.delete(token);
  }
}

const loginSystem = new LoginSystem();
loginSystem.register('channaaa', 'secret123');
const token = loginSystem.login('channaaa', 'secret123');
console.log('Logged in with session:', token);
loginSystem.logout(token);
console.log('Logged out successfully');
`;
        }
    }

    buildCrudAppTemplate(languageSpec = { language: 'javascript' }) {
        switch (languageSpec.language) {
            case 'typescript':
                return `type Task = { id: number; title: string; completed: boolean };

class CrudApp {
  private tasks: Task[] = [];

  create(title: string): Task {
    const task = { id: this.tasks.length + 1, title, completed: false };
    this.tasks.push(task);
    return task;
  }

  list(): Task[] {
    return this.tasks;
  }

  update(taskId: number, updates: Partial<Task>): Task {
    const task = this.tasks.find(item => item.id === taskId);
    if (!task) throw new Error('Task not found');
    Object.assign(task, updates);
    return task;
  }

  delete(taskId: number): Task {
    const index = this.tasks.findIndex(item => item.id === taskId);
    if (index === -1) throw new Error('Task not found');
    return this.tasks.splice(index, 1)[0];
  }
}

const app = new CrudApp();
app.create('Ship SUNDAY V1');
app.create('Test voice mode');
app.update(2, { completed: true });
console.log(app.list());
app.delete(1);
console.log(app.list());
`;
            case 'python':
                return `class CrudApp:
    def __init__(self):
        self.tasks = []

    def create(self, title):
        task = {"id": len(self.tasks) + 1, "title": title, "completed": False}
        self.tasks.append(task)
        return task

    def list(self):
        return self.tasks

    def update(self, task_id, updates):
        task = next((item for item in self.tasks if item["id"] == task_id), None)
        if not task:
            raise ValueError("Task not found")
        task.update(updates)
        return task

    def delete(self, task_id):
        index = next((i for i, item in enumerate(self.tasks) if item["id"] == task_id), -1)
        if index == -1:
            raise ValueError("Task not found")
        return self.tasks.pop(index)


app = CrudApp()
app.create("Ship SUNDAY V1")
app.create("Test voice mode")
app.update(2, {"completed": True})
print(app.list())
app.delete(1)
print(app.list())
`;
            case 'java':
                return `import java.util.ArrayList;
import java.util.List;

class Task {
    int id;
    String title;
    boolean completed;

    Task(int id, String title) {
        this.id = id;
        this.title = title;
        this.completed = false;
    }

    @Override
    public String toString() {
        return "Task{id=" + id + ", title='" + title + "', completed=" + completed + "}";
    }
}

public class CrudApp {
    private final List<Task> tasks = new ArrayList<>();

    public Task create(String title) {
        Task task = new Task(tasks.size() + 1, title);
        tasks.add(task);
        return task;
    }

    public List<Task> list() {
        return tasks;
    }

    public Task update(int taskId, boolean completed) {
        Task task = tasks.stream()
            .filter(item -> item.id == taskId)
            .findFirst()
            .orElseThrow(() -> new IllegalArgumentException("Task not found"));
        task.completed = completed;
        return task;
    }

    public Task delete(int taskId) {
        Task task = tasks.stream()
            .filter(item -> item.id == taskId)
            .findFirst()
            .orElseThrow(() -> new IllegalArgumentException("Task not found"));
        tasks.remove(task);
        return task;
    }

    public static void main(String[] args) {
        CrudApp app = new CrudApp();
        app.create("Ship SUNDAY V1");
        app.create("Test voice mode");
        app.update(2, true);
        System.out.println(app.list());
        app.delete(1);
        System.out.println(app.list());
    }
}
`;
            case 'javascript':
            default:
                return `class CrudApp {
  constructor() {
    this.tasks = [];
  }

  create(title) {
    const task = { id: this.tasks.length + 1, title, completed: false };
    this.tasks.push(task);
    return task;
  }

  list() {
    return this.tasks;
  }

  update(taskId, updates) {
    const task = this.tasks.find(item => item.id === taskId);
    if (!task) throw new Error('Task not found');
    Object.assign(task, updates);
    return task;
  }

  delete(taskId) {
    const index = this.tasks.findIndex(item => item.id === taskId);
    if (index === -1) throw new Error('Task not found');
    return this.tasks.splice(index, 1)[0];
  }
}

const app = new CrudApp();
app.create('Ship SUNDAY V1');
app.create('Test voice mode');
app.update(2, { completed: true });
console.log(app.list());
app.delete(1);
console.log(app.list());
`;
        }
    }

    buildBlueprintArtifact(input = '', languageSpec = { language: 'javascript' }) {
        const blueprint = this.detectBlueprint(input, languageSpec);
        if (!blueprint || !this.supportsBlueprint(languageSpec, blueprint)) {
            return null;
        }

        if (blueprint === FAST_TEMPLATE_BLUEPRINTS.calculator) {
            return {
                blueprint,
                code: this.buildCalculatorTemplate(languageSpec)
            };
        }

        if (blueprint === FAST_TEMPLATE_BLUEPRINTS.addFunction) {
            return {
                blueprint,
                code: this.buildAddFunctionTemplate(languageSpec)
            };
        }

        if (blueprint === FAST_TEMPLATE_BLUEPRINTS.reverseString) {
            return {
                blueprint,
                code: this.buildReverseStringTemplate(languageSpec)
            };
        }

        if (blueprint === FAST_TEMPLATE_BLUEPRINTS.exceptionHandling) {
            return {
                blueprint,
                code: this.buildExceptionHandlingTemplate(languageSpec)
            };
        }

        if (blueprint === FAST_TEMPLATE_BLUEPRINTS.libraryManagement) {
            return {
                blueprint,
                code: this.buildLibraryManagementTemplate(languageSpec)
            };
        }

        if (blueprint === FAST_TEMPLATE_BLUEPRINTS.mergeIntervals) {
            return {
                blueprint,
                code: this.buildMergeIntervalsTemplate(languageSpec)
            };
        }

        if (blueprint === FAST_TEMPLATE_BLUEPRINTS.binarySearchTree) {
            return {
                blueprint,
                code: this.buildBinarySearchTreeTemplate(languageSpec)
            };
        }

        if (blueprint === FAST_TEMPLATE_BLUEPRINTS.linkedList) {
            return {
                blueprint,
                code: this.buildLinkedListTemplate(languageSpec)
            };
        }

        if (blueprint === FAST_TEMPLATE_BLUEPRINTS.stackQueue) {
            return {
                blueprint,
                code: this.buildStackQueueTemplate(languageSpec)
            };
        }

        if (blueprint === FAST_TEMPLATE_BLUEPRINTS.restApi) {
            return {
                blueprint,
                code: this.buildRestApiTemplate(languageSpec)
            };
        }

        if (blueprint === FAST_TEMPLATE_BLUEPRINTS.loginSystem) {
            return {
                blueprint,
                code: this.buildLoginSystemTemplate(languageSpec)
            };
        }

        if (blueprint === FAST_TEMPLATE_BLUEPRINTS.crudApp) {
            return {
                blueprint,
                code: this.buildCrudAppTemplate(languageSpec)
            };
        }

        return null;
    }

    emitRuntimeProgress(runtime = {}, content = '', details = {}) {
        if (typeof runtime.emitEvent !== 'function') {
            return;
        }

        runtime.emitEvent('task_progress', content, {
            agent: this.name.toLowerCase(),
            ...details
        });
    }

    buildFastPreview(input = '') {
        const normalized = String(input || '').trim().toLowerCase();
        if (this.isCodeArtifactRequest(input)) {
            const languageSpec = this.inferLanguageSpec(input);
            return `Dex is drafting the ${languageSpec.language} code now.`;
        }

        if (/\b(debug|fix|error|bug)\b/.test(normalized)) {
            return 'Dex is checking the bug now.';
        }

        if (/\b(explain|review|analyze|refactor)\b/.test(normalized)) {
            return 'Dex is reviewing the code now.';
        }

        return 'Dex is working through the coding task now.';
    }

    extractCodeContent(responseText = '', languageSpec = { language: 'javascript' }) {
        const text = String(responseText || '').trim();
        const fencedMatch = text.match(/```(?:[a-z0-9+#.-]+)?\n([\s\S]*?)```/i);
        if (fencedMatch) {
            return fencedMatch[1].trim();
        }

        return text;
    }

    async writeArtifactFile(filePath, code) {
        try {
            await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
            await fs.promises.writeFile(filePath, code, 'utf8');
            return {
                success: true,
                filePath
            };
        } catch (error) {
            return {
                success: false,
                error: error.message
            };
        }
    }

    getArtifactValidationKind(languageSpec = { language: 'javascript' }) {
        const language = String(languageSpec.language || '').toLowerCase();

        if (language === 'javascript') {
            return 'javascript';
        }

        if (language === 'python') {
            return 'python';
        }

        if (language === 'java') {
            return 'java';
        }

        if (language === 'json') {
            return 'json';
        }

        return null;
    }

    async validateArtifactCode(code = '', targetPath = '', languageSpec = { language: 'javascript' }) {
        const validationKind = this.getArtifactValidationKind(languageSpec);
        if (!validationKind) {
            return {
                attempted: false,
                passed: true,
                kind: null,
                summary: null
            };
        }

        if (validationKind === 'json') {
            try {
                JSON.parse(code);
                return {
                    attempted: true,
                    passed: true,
                    kind: validationKind,
                    summary: 'JSON parsed successfully.'
                };
            } catch (error) {
                return {
                    attempted: true,
                    passed: false,
                    kind: validationKind,
                    summary: error.message
                };
            }
        }

        const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'sunday-dex-validate-'));
        const tempPath = path.join(tempDir, path.basename(targetPath || `artifact${languageSpec.extension || ''}`));

        try {
            await fs.promises.writeFile(tempPath, code, 'utf8');

            if (validationKind === 'javascript') {
                await execFileAsync('node', ['--check', tempPath]);
            } else if (validationKind === 'python') {
                await execFileAsync('python3', ['-m', 'py_compile', tempPath]);
            } else if (validationKind === 'java') {
                await execFileAsync('javac', [tempPath], { cwd: tempDir });
            }

            return {
                attempted: true,
                passed: true,
                kind: validationKind,
                summary: `${validationKind} validation passed.`
            };
        } catch (error) {
            const summary = [error.stderr, error.stdout, error.message]
                .filter(Boolean)
                .join('\n')
                .trim()
                .slice(0, 600);

            return {
                attempted: true,
                passed: false,
                kind: validationKind,
                summary: summary || `${validationKind} validation failed.`
            };
        } finally {
            await fs.promises.rm(tempDir, { recursive: true, force: true });
        }
    }

    buildArtifactRepairPrompt(input = '', languageSpec = { language: 'javascript' }, code = '', validationSummary = '') {
        const trimmedError = String(validationSummary || '').slice(0, 800);
        return `Fix this ${languageSpec.language} file so it passes validation and still matches the original request.
Original request: ${input}
Validation error:
${trimmedError}

Return only code.
No markdown.
Keep it as a single complete runnable file.

Code:
${code}`;
    }

    async repairArtifactCode(input, context = {}, activeModel, artifactModel, languageSpec, code, validationSummary, generationConfig = {}) {
        const repairModel = artifactModel === 'instant-template'
            ? this.selectArtifactModel(activeModel, context, input)
            : artifactModel;
        const response = await unifiedAI.generateResponse(repairModel, this.buildArtifactRepairPrompt(
            input,
            languageSpec,
            code,
            validationSummary
        ), {
            temperature: 0.1,
            num_predict: Math.max(generationConfig.num_predict || 160, 160),
            purpose: 'core_coding',
            allowCloudFallback: false,
            localOnly: true
        });

        if (!response.success) {
            return {
                success: false,
                model: repairModel,
                error: response.error || 'Failed to repair generated code'
            };
        }

        return {
            success: true,
            model: repairModel,
            code: this.extractCodeContent(response.response, languageSpec)
        };
    }

    async generateAndSaveArtifact(input, context = {}, runtime = {}, activeModel) {
        const languageSpec = this.inferLanguageSpec(input);
        const generationConfig = this.getArtifactGenerationConfig(input);
        const complexity = this.classifyArtifactComplexity(input);
        const targetPath = this.resolveArtifactPath(input, languageSpec);
        const blueprintArtifact = this.buildBlueprintArtifact(input, languageSpec);
        const artifactModel = blueprintArtifact
            ? 'instant-template'
            : this.selectArtifactModel(activeModel, context, input);
        const prompt = this.buildArtifactPrompt(input, languageSpec);

        this.emitRuntimeProgress(runtime, `Creating ${languageSpec.language} code...`, {
            phase: 'generating',
            complexity,
            model: artifactModel
        });

        let code = '';
        if (blueprintArtifact) {
            this.emitRuntimeProgress(runtime, 'Using fast project scaffold...', {
                phase: 'scaffolding',
                complexity,
                model: artifactModel,
                blueprint: blueprintArtifact.blueprint
            });
            code = blueprintArtifact.code;
        } else {
            const response = await unifiedAI.generateResponse(artifactModel, prompt, {
                temperature: generationConfig.temperature,
                num_predict: generationConfig.num_predict,
                purpose: 'core_coding',
                allowCloudFallback: false,
                localOnly: true
            });

            if (!response.success) {
                throw new Error(response.error || 'Failed to generate code');
            }

            code = this.extractCodeContent(response.response, languageSpec);
        }

        if (!code) {
            throw new Error('The coding model returned an empty file.');
        }

        let validation = await this.validateArtifactCode(code, targetPath, languageSpec);
        let validationModel = artifactModel;
        let repaired = false;

        if (validation.attempted && !validation.passed) {
            this.emitRuntimeProgress(runtime, 'Validation failed. Repairing generated code...', {
                phase: 'repairing',
                complexity,
                model: artifactModel,
                validation: validation.kind
            });

            const repairResult = await this.repairArtifactCode(
                input,
                context,
                activeModel,
                artifactModel,
                languageSpec,
                code,
                validation.summary,
                generationConfig
            );

            if (!repairResult.success || !repairResult.code) {
                throw new Error(`Generated code failed validation: ${validation.summary}`);
            }

            code = repairResult.code;
            validationModel = repairResult.model;
            repaired = true;
            validation = await this.validateArtifactCode(code, targetPath, languageSpec);

            if (validation.attempted && !validation.passed) {
                throw new Error(`Generated code failed validation after repair: ${validation.summary}`);
            }
        }

        this.emitRuntimeProgress(runtime, `Saving file to Sunday Workspace...`, {
            phase: 'saving',
            complexity,
            model: validationModel
        });

        const writeResult = await this.writeArtifactFile(targetPath, code);
        if (!writeResult.success) {
            throw new Error(writeResult.message || writeResult.error || 'Failed to save generated code');
        }

        const relativePath = path.relative(process.cwd(), targetPath) || targetPath;
        const displayPath = this.formatDisplayPath(targetPath);
        this.emitRuntimeProgress(runtime, `Created ${path.basename(targetPath)}.`, {
            phase: 'saved',
            complexity,
            model: validationModel,
            path: targetPath
        });

        return {
            success: true,
            agent: this.name,
            response: `Dex created a ${languageSpec.language} file for you and saved it to ${displayPath}.`,
            finalResponse: `Dex created a ${languageSpec.language} file for you and saved it to ${displayPath}.`,
            fastPreview: this.buildFastPreview(input),
            verifiedStart: true,
            model: validationModel,
            savedFile: {
                path: targetPath,
                displayPath,
                relativePath,
                language: languageSpec.language
            },
            validation: {
                attempted: validation.attempted,
                passed: validation.passed,
                kind: validation.kind,
                repaired,
                summary: validation.summary
            },
            code
        };
    }

    buildMessages(input, context) {
        const systemPrompt = `You are Dex, a coding and development specialist.
You write clean, efficient, and well-documented code.
You prefer modern best practices and patterns.
When writing code, include brief comments explaining complex logic.
Always consider error handling and edge cases.
Format code in markdown code blocks with language specified.`;

        const messages = [
            { role: 'system', content: systemPrompt }
        ];

        // Add file context if provided
        if (context.files) {
            messages.push({
                role: 'system',
                content: `Current file context:\n${context.files}`
            });
        }

        // Add conversation history
        messages.push(...this.conversationHistory);

        // Use context manager to prune if needed
        const prunedMessages = contextManager.pruneMessages(messages, 1000);
        
        return prunedMessages;
    }

    addToHistory(role, content) {
        this.conversationHistory.push({ role, content });
        
        if (this.conversationHistory.length > this.contextWindow * 2) {
            this.conversationHistory = this.conversationHistory.slice(-this.contextWindow * 2);
        }
    }

    extractFileOperations(response) {
        const operations = [];
        const patterns = [
            /```(?:write|create):([^\s\n]+)\n([\s\S]*?)```/g,
            /```(?:edit):([^\s\n]+)\n([\s\S]*?)```/g,
            /```(?:read):([^\s\n]+)\n```/g
        ];

        for (const pattern of patterns) {
            let match;
            while ((match = pattern.exec(response)) !== null) {
                operations.push({
                    type: pattern.source.includes('write') || pattern.source.includes('create') ? 'write' : 
                          pattern.source.includes('edit') ? 'edit' : 'read',
                    path: match[1],
                    content: match[2] || ''
                });
            }
        }

        return operations;
    }

    async executeFileOperations(operations, runtime = {}) {
        const results = [];
        
        for (const op of operations) {
            try {
                let result;
                if (op.type === 'write') {
                    result = await toolManager.execute({
                        tool: 'file',
                        action: 'writeFile',
                        args: {
                            filePath: op.path,
                            content: op.content
                        },
                        timeout_ms: 10000,
                        safety_level: 'guarded-write',
                        retry_policy: {
                            max_attempts: 2,
                            backoff_ms: 200
                        },
                        task_id: runtime.taskId,
                        event_sink: runtime.emitEvent
                    });
                } else if (op.type === 'edit') {
                    result = await toolManager.execute({
                        tool: 'file',
                        action: 'editFile',
                        args: {
                            filePath: op.path,
                            oldContent: '', // Would need more context
                            newContent: op.content
                        },
                        timeout_ms: 10000,
                        safety_level: 'guarded-write',
                        retry_policy: {
                            max_attempts: 2,
                            backoff_ms: 200
                        },
                        task_id: runtime.taskId,
                        event_sink: runtime.emitEvent
                    });
                } else if (op.type === 'read') {
                    result = await toolManager.execute({
                        tool: 'file',
                        action: 'readFile',
                        args: {
                            filePath: op.path
                        },
                        timeout_ms: 5000,
                        safety_level: 'safe-read',
                        retry_policy: {
                            max_attempts: 1
                        },
                        task_id: runtime.taskId,
                        event_sink: runtime.emitEvent
                    });
                }
                results.push({ operation: op, result });
            } catch (error) {
                results.push({ operation: op, error: error.message });
            }
        }
        
        return results;
    }

    async generateCode(prompt, language = 'javascript') {
        const systemPrompt = `You are a code generation specialist. Generate clean, production-ready code in ${language}.
Include error handling and comments where appropriate. Return only the code, no explanations.`;
        
        const response = await unifiedAI.generateResponse(this.model, `${systemPrompt}\n\n${prompt}`, {
            temperature: 0.2,
            purpose: 'core_coding',
            allowCloudFallback: false,
            localOnly: true
        });
        
        return response;
    }

    async debugCode(code, error) {
        const prompt = `Debug this code:\n\`\`\`\n${code}\n\`\`\`\nError: ${error}\n\nIdentify the issue and provide a fix.`;
        
        const response = await unifiedAI.generateResponse(this.model, prompt, {
            temperature: 0.3,
            purpose: 'core_coding',
            allowCloudFallback: false,
            localOnly: true
        });
        
        return response;
    }

    clearHistory() {
        this.conversationHistory = [];
    }

    getStatus() {
        return {
            agent: this.name,
            model: this.model,
            contextWindow: this.contextWindow,
            historyLength: this.conversationHistory.length,
            active: true
        };
    }
}

const dexAgent = new DexAgent();

module.exports = dexAgent;
