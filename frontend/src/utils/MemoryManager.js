class MemoryManager {
  static memoryCache = {
    value: { facts: [], favoriteApps: {}, routines: {}, recentTasks: [] },
    expiresAt: 0
  };

  static getDefaultMemory() {
    return { facts: [], favoriteApps: {}, routines: {}, recentTasks: [] };
  }

  static peekCachedMemory() {
    const now = Date.now();
    if (this.memoryCache.value && this.memoryCache.expiresAt > now) {
      return this.memoryCache.value;
    }

    return this.getDefaultMemory();
  }

  static async fetchMemory(options = {}) {
    const defaultMemory = this.getDefaultMemory();
    const timeoutMs = options.timeoutMs || 250;
    const cacheTtlMs = options.cacheTtlMs || 30000;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const res = await fetch('http://localhost:3001/api/memory', controller ? { signal: controller.signal } : undefined);
      const data = await res.json();
      if (data.success && data.memory) {
        this.memoryCache = {
          value: data.memory,
          expiresAt: Date.now() + cacheTtlMs
        };
        return data.memory;
      }
    } catch (e) {
      console.warn('Could not fetch memory from backend SQLite', e);
    } finally {
      if (timer) clearTimeout(timer);
    }
    return defaultMemory;
  }

  static clearCache() {
    this.memoryCache = {
      value: this.getDefaultMemory(),
      expiresAt: 0
    };
  }

  static async savePreference(key, value, source = 'frontend') {
    try {
      await fetch('http://localhost:3001/api/memory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'setPreference', payload: { key, value, source } })
      });
      this.clearCache();
    } catch (e) {
      console.warn('Failed to save preference', e);
    }
  }

  static async learnFact(fact) {
    try {
      await fetch('http://localhost:3001/api/memory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'addFact', payload: { fact } })
      });
    } catch (e) {
      console.warn('Failed to save fact', e);
    }
  }

  static async saveRoutine(name, sequenceStr) {
    try {
      await fetch('http://localhost:3001/api/memory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'addRoutine', payload: { name, sequence: sequenceStr.trim() } })
      });
    } catch (e) {
      console.warn('Failed to save routine', e);
    }
  }

  static async trackAppUsage(appName) {
    try {
      await fetch('http://localhost:3001/api/memory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'trackApp', payload: { appName } })
      });
    } catch (e) {
      console.warn('Failed to track app usage', e);
    }
  }

  static async logRecentTask(description) {
    try {
      await fetch('http://localhost:3001/api/memory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'addRecentTask', payload: { description } })
      });
    } catch (e) {
      console.warn('Failed to log recent task', e);
    }
  }

  static async fetchRoutineSuggestions(options = {}) {
    const limit = options.limit || 3;
    const minRepeats = options.minRepeats || 2;
    try {
      const res = await fetch(`http://localhost:3001/api/routines?limit=${limit}&minRepeats=${minRepeats}`);
      const data = await res.json();
      return data.success && Array.isArray(data.suggestions) ? data.suggestions : [];
    } catch (e) {
      console.warn('Failed to fetch routine suggestions', e);
      return [];
    }
  }

  static formatMemoryForPrompt(mem) {
    if (!mem) return "Here is your Long-Term Memory regarding the User:\n- Core Facts: None yet.\n";

    let promptChunk = "Here is your Long-Term Memory regarding the User:\n";

    if (mem.facts && mem.facts.length > 0) {
      promptChunk += "- Core Facts:\n" + mem.facts.map(f => `  * ${f}`).join('\n') + "\n";
    } else {
      promptChunk += "- Core Facts: None yet.\n";
    }

    if (mem.favoriteApps && Object.keys(mem.favoriteApps).length > 0) {
      const apps = Object.entries(mem.favoriteApps).sort((a, b) => b[1] - a[1]).map(seq => seq[0]);
      promptChunk += "- Frequently Used Apps: " + apps.join(', ') + "\n";
    }

    if (mem.recentTasks && mem.recentTasks.length > 0) {
      promptChunk += "- Recent Tasks (Episodic Memory of what you just finished):\n" + mem.recentTasks.map(t => {
        if (typeof t === 'string') return `  * ${t}`;
        return `  * ${t.description} [status: ${t.status || 'completed'}]`;
      }).join('\n') + "\n";
    }

    if (mem.routines && Object.keys(mem.routines).length > 0) {
      promptChunk += "- Saved Macros (When the user asks for these, output their exact sequence of tags):\n" + Object.entries(mem.routines).map(([name, sequence]) => `  * "${name}" MACRO SEQUENCE -> \n${sequence}\n`).join('\n') + "\n";
    }

    if (mem.preferences && Object.keys(mem.preferences).length > 0) {
      promptChunk += "- Saved Preferences:\n" + Object.entries(mem.preferences).map(([key, pref]) => {
        const value = pref && typeof pref === 'object' ? pref.value : pref;
        return `  * ${key}: ${value}`;
      }).join('\n') + "\n";
    }

    if (mem.activeTasks && mem.activeTasks.length > 0) {
      promptChunk += "- Ongoing Tasks:\n" + mem.activeTasks.map(task => `  * ${task.description} [${task.status}]`).join('\n') + "\n";
    }

    if (mem.projectContexts && mem.projectContexts.length > 0) {
      promptChunk += "- Project Context:\n" + mem.projectContexts.map(project => `  * ${project.key}: ${project.content}`).join('\n') + "\n";
    }

    if (mem.recentConversations && mem.recentConversations.length > 0) {
      promptChunk += "- Recent Conversation History:\n";
      mem.recentConversations.forEach(conv => {
        promptChunk += `  ${conv.role}: ${conv.content}\n`;
      });
      promptChunk += "\n";
    }

    return promptChunk;
  }
}

export default MemoryManager;
