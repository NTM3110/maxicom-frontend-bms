/* DOM methods used by the BMS frontend and Svelte runtime. */
(function () {
	if (!Node.prototype.getRootNode) {
		Node.prototype.getRootNode = function () {
			var root = this;
			while (root.parentNode) root = root.parentNode;
			return root;
		};
	}
	if (!('isConnected' in Node.prototype)) {
		Object.defineProperty(Node.prototype, 'isConnected', {
			get: function () { return this.getRootNode().nodeType === 9; }
		});
	}
	if (!Element.prototype.toggleAttribute) {
		Element.prototype.toggleAttribute = function (name, force) {
			var add = arguments.length > 1 ? !!force : !this.hasAttribute(name);
			if (add && !this.hasAttribute(name)) this.setAttribute(name, '');
			if (!add) this.removeAttribute(name);
			return add;
		};
	}
	if (!window.customElements) window.customElements = { get: function () {} };
})();
