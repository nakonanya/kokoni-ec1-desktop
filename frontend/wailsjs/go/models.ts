export namespace main {
	
	export class SelectedGcode {
	    path: string;
	    name: string;
	    dir: string;
	
	    static createFrom(source: any = {}) {
	        return new SelectedGcode(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.name = source["name"];
	        this.dir = source["dir"];
	    }
	}

}

