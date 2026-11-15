import {handle} from '../../server/community.js';
export const onRequest = ({request,env}) => handle(request,env);
