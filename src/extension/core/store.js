(() => {
  const rules = globalThis.TpuFilter.rules;
  function createStore(storage) {
    let tail = Promise.resolve();
    function key(group) {
      if (!/^\d+$/.test(group)) throw new rules.RuleError('unknownGroup');
      return `tpuScheduleFilter:${group}`;
    }
    async function get(group) {
      const name = key(group);
      const data = await storage.get(name);
      return data[name] === undefined ? rules.emptyState() : rules.validateState(data[name]);
    }
    function write(group, change, extra = {}) {
      const operation = tail.then(async () => {
        const state = change(await get(group));
        await storage.set({ [key(group)]: state, ...extra });
        return state;
      });
      tail = operation.catch(() => {});
      return operation;
    }
    function update(group, action, item) {
      return write(group, state => {
        if (item.group !== group) throw new rules.RuleError('groupMismatch');
        return rules.change(state, action, item);
      });
    }
    function add(target, action, item) {
      return write(target.group, state => rules.changeAddition(state, action, item),
        { tpuLastTarget: { group: target.group, label: target.label } });
    }
    function editAddition(group, action, item) {
      return write(group, state => rules.changeAddition(state, action, item));
    }
    return { get, update, add, editAddition };
  }
  globalThis.TpuFilter.createStore = createStore;
  if (typeof module !== 'undefined') module.exports = createStore;
})();
