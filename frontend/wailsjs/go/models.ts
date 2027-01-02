export namespace app {
	
	export class CreatedNote {
	    entry?: model.Entry;
	    created: boolean;
	
	    static createFrom(source: any = {}) {
	        return new CreatedNote(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.entry = this.convertValues(source["entry"], model.Entry);
	        this.created = source["created"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class DeleteResult {
	    cancelled?: boolean;
	    warning?: string;
	
	    static createFrom(source: any = {}) {
	        return new DeleteResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.cancelled = source["cancelled"];
	        this.warning = source["warning"];
	    }
	}
	export class NoteContent {
	    content: string;
	    version: string;
	    notUTF8?: boolean;
	
	    static createFrom(source: any = {}) {
	        return new NoteContent(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.content = source["content"];
	        this.version = source["version"];
	        this.notUTF8 = source["notUTF8"];
	    }
	}
	export class RenamePlan {
	    from: string;
	    to: string;
	    path: string;
	    notes: string[];
	    skipped: string[];
	
	    static createFrom(source: any = {}) {
	        return new RenamePlan(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.from = source["from"];
	        this.to = source["to"];
	        this.path = source["path"];
	        this.notes = source["notes"];
	        this.skipped = source["skipped"];
	    }
	}
	export class RenameResult {
	    entry?: model.Entry;
	    rewritten: number;
	    failed: string[];
	    skipped: string[];
	    warning?: string;
	
	    static createFrom(source: any = {}) {
	        return new RenameResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.entry = this.convertValues(source["entry"], model.Entry);
	        this.rewritten = source["rewritten"];
	        this.failed = source["failed"];
	        this.skipped = source["skipped"];
	        this.warning = source["warning"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class SaveResult {
	    conflict?: boolean;
	    version: string;
	    entry?: model.Entry;
	
	    static createFrom(source: any = {}) {
	        return new SaveResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.conflict = source["conflict"];
	        this.version = source["version"];
	        this.entry = this.convertValues(source["entry"], model.Entry);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class Status {
	    root: string;
	    entryCount: number;
	    tagCount: number;
	    scanning: boolean;
	    maxEntries: number;
	    remaining: number;
	
	    static createFrom(source: any = {}) {
	        return new Status(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.root = source["root"];
	        this.entryCount = source["entryCount"];
	        this.tagCount = source["tagCount"];
	        this.scanning = source["scanning"];
	        this.maxEntries = source["maxEntries"];
	        this.remaining = source["remaining"];
	    }
	}

}

export namespace linkcard {
	
	export class Preview {
	    url: string;
	    kind: string;
	    title: string;
	    description?: string;
	    image?: string;
	    siteName?: string;
	    author?: string;
	    start?: number;
	
	    static createFrom(source: any = {}) {
	        return new Preview(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.url = source["url"];
	        this.kind = source["kind"];
	        this.title = source["title"];
	        this.description = source["description"];
	        this.image = source["image"];
	        this.siteName = source["siteName"];
	        this.author = source["author"];
	        this.start = source["start"];
	    }
	}

}

export namespace model {
	
	export class Entry {
	    path: string;
	    relPath: string;
	    name: string;
	    ext: string;
	    size: number;
	    // Go type: time
	    modTime: any;
	    tags: string[];
	    title: string;
	    preview?: string;
	    thumbnail?: string;
	    links?: string[];
	    err?: string;
	    missing?: boolean;
	
	    static createFrom(source: any = {}) {
	        return new Entry(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.relPath = source["relPath"];
	        this.name = source["name"];
	        this.ext = source["ext"];
	        this.size = source["size"];
	        this.modTime = this.convertValues(source["modTime"], null);
	        this.tags = source["tags"];
	        this.title = source["title"];
	        this.preview = source["preview"];
	        this.thumbnail = source["thumbnail"];
	        this.links = source["links"];
	        this.err = source["err"];
	        this.missing = source["missing"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

}

export namespace settings {
	
	export class Settings {
	    version: number;
	    startupMode: string;
	    startupFolder?: string;
	    lastFolder?: string;
	    sort: string;
	    scanLimit: number;
	    theme: string;
	
	    static createFrom(source: any = {}) {
	        return new Settings(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.version = source["version"];
	        this.startupMode = source["startupMode"];
	        this.startupFolder = source["startupFolder"];
	        this.lastFolder = source["lastFolder"];
	        this.sort = source["sort"];
	        this.scanLimit = source["scanLimit"];
	        this.theme = source["theme"];
	    }
	}

}

export namespace store {
	
	export class RelatedNote {
	    target?: string;
	    tag?: string;
	    path?: string;
	    title: string;
	    relPath?: string;
	    preview?: string;
	    thumbnail?: string;
	
	    static createFrom(source: any = {}) {
	        return new RelatedNote(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.target = source["target"];
	        this.tag = source["tag"];
	        this.path = source["path"];
	        this.title = source["title"];
	        this.relPath = source["relPath"];
	        this.preview = source["preview"];
	        this.thumbnail = source["thumbnail"];
	    }
	}
	export class RelatedGroup {
	    tag?: string;
	    note?: RelatedNote;
	    notes: RelatedNote[];
	
	    static createFrom(source: any = {}) {
	        return new RelatedGroup(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.tag = source["tag"];
	        this.note = this.convertValues(source["note"], RelatedNote);
	        this.notes = this.convertValues(source["notes"], RelatedNote);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class Related {
	    groups: RelatedGroup[];
	    missingLinks: string[];
	    missingTags: string[];
	
	    static createFrom(source: any = {}) {
	        return new Related(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.groups = this.convertValues(source["groups"], RelatedGroup);
	        this.missingLinks = source["missingLinks"];
	        this.missingTags = source["missingTags"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	
	export class Result {
	    entries: model.Entry[];
	    total: number;
	    head: number;
	    pins: string[];
	
	    static createFrom(source: any = {}) {
	        return new Result(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.entries = this.convertValues(source["entries"], model.Entry);
	        this.total = source["total"];
	        this.head = source["head"];
	        this.pins = source["pins"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class SearchOptions {
	    query: string;
	    sort: string;
	    offset: number;
	    limit: number;
	
	    static createFrom(source: any = {}) {
	        return new SearchOptions(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.query = source["query"];
	        this.sort = source["sort"];
	        this.offset = source["offset"];
	        this.limit = source["limit"];
	    }
	}

}

