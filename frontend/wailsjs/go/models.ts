export namespace main {
	
	export class AppConfig {
	    adb_target: string;
	    adb_path: string;
	    local_port: number;
	    remote_port: number;
	    launcher_path: string;
	    agent_dir: string;
	    auto_connect: boolean;
	    gcode_default_dir: string;
	    custom_api_base: string;
	
	    static createFrom(source: any = {}) {
	        return new AppConfig(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.adb_target = source["adb_target"];
	        this.adb_path = source["adb_path"];
	        this.local_port = source["local_port"];
	        this.remote_port = source["remote_port"];
	        this.launcher_path = source["launcher_path"];
	        this.agent_dir = source["agent_dir"];
	        this.auto_connect = source["auto_connect"];
	        this.gcode_default_dir = source["gcode_default_dir"];
	        this.custom_api_base = source["custom_api_base"];
	    }
	}
	export class ConfigResponse {
	    config: AppConfig;
	    config_path: string;
	    api_base: string;
	    platform: string;
	    configured: boolean;
	    embedded_server_version: string;
	
	    static createFrom(source: any = {}) {
	        return new ConfigResponse(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.config = this.convertValues(source["config"], AppConfig);
	        this.config_path = source["config_path"];
	        this.api_base = source["api_base"];
	        this.platform = source["platform"];
	        this.configured = source["configured"];
	        this.embedded_server_version = source["embedded_server_version"];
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
	export class SetupResult {
	    success: boolean;
	    cancelled: boolean;
	    message: string;
	    diagnostics: string;
	    api_base: string;
	
	    static createFrom(source: any = {}) {
	        return new SetupResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.success = source["success"];
	        this.cancelled = source["cancelled"];
	        this.message = source["message"];
	        this.diagnostics = source["diagnostics"];
	        this.api_base = source["api_base"];
	    }
	}

}

