import {createP2Runtime} from '../cloud/p2-runtime.mjs';
import {createApi} from '../cloud/p2-adapter.mjs';
let pending;
function runtime(){if(!pending)pending=createP2Runtime().catch(e=>{pending=undefined;throw e;});return pending;}
export default createApi(runtime);