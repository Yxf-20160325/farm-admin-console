// Express 4 不会捕获 async handler 里 reject 的 Promise，
// 这里给 app / Router 的 HTTP 动词方法打补丁，自动把异常交给 next(err)。
export function patchAsyncErrors(express) {
  const methods = ['get', 'post', 'put', 'delete', 'patch'];
  const wrap = (fn) => {
    if (typeof fn !== 'function' || fn.__asyncWrapped) return fn;
    const w = function (...args) {
      const maybe = fn.apply(this, args);
      if (maybe && typeof maybe.catch === 'function') {
        maybe.catch(args[args.length - 1]);
      }
      return maybe;
    };
    w.__asyncWrapped = true;
    return w;
  };
  // application
  for (const m of methods) {
    const orig = express.application[m];
    if (!orig || orig.__asyncWrapped) continue;
    const patched = function (path, ...handlers) {
      return orig.call(this, path, ...handlers.map(wrap));
    };
    patched.__asyncWrapped = true;
    express.application[m] = patched;
  }
  // Router 实例原型
  const tmp = express.Router();
  const rProto = Object.getPrototypeOf(tmp);
  for (const m of methods) {
    const orig = rProto[m];
    if (!orig || orig.__asyncWrapped) continue;
    const patched = function (path, ...handlers) {
      return orig.call(this, path, ...handlers.map(wrap));
    };
    patched.__asyncWrapped = true;
    rProto[m] = patched;
  }
}
