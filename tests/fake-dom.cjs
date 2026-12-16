'use strict';

// Tiny DOM stand-in for running the panel scripts inside Node's vm without a browser.
// It records the exact nodes built by the Markdown renderer so tests can assert structure and escaping.
function createDocument() {
  function Element(tag, ownerDocument) {
    this.tagName = String(tag).toLowerCase();
    this.nodeType = 1;
    this.ownerDocument = ownerDocument;
    this.childNodes = [];
    this.parentNode = null;
    this.attrs = {};
    this._text = '';
    this._listeners = {};
  }

  Object.defineProperty(Element.prototype, 'firstChild', {
    get() { return this.childNodes[0] || null; }
  });
  Object.defineProperty(Element.prototype, 'textContent', {
    get() {
      var text = this._text;
      for (var i = 0; i < this.childNodes.length; i++) text += this.childNodes[i].textContent;
      return text;
    },
    set(value) {
      for (var i = 0; i < this.childNodes.length; i++) this.childNodes[i].parentNode = null;
      this.childNodes = [];
      this._text = String(value == null ? '' : value);
    }
  });
  Object.defineProperty(Element.prototype, 'className', {
    get() { return this.attrs['class'] || ''; },
    set(value) {
      if (value) this.attrs['class'] = String(value);
      else delete this.attrs['class'];
    }
  });
  Object.defineProperty(Element.prototype, 'innerHTML', {
    get() { return serializeChildren(this); },
    set() { throw new Error('innerHTML must not be assigned'); }
  });
  Element.prototype.setAttribute = function (name, value) {
    this.attrs[String(name).toLowerCase()] = String(value);
  };
  Element.prototype.getAttribute = function (name) {
    var key = String(name).toLowerCase();
    return Object.prototype.hasOwnProperty.call(this.attrs, key) ? this.attrs[key] : null;
  };
  Element.prototype.appendChild = function (child) {
    if (child.nodeType === 11) {
      while (child.childNodes.length) this.appendChild(child.childNodes[0]);
      return child;
    }
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  };
  Element.prototype.removeChild = function (child) {
    var index = this.childNodes.indexOf(child);
    if (index === -1) throw new Error('The node is not a child of this element.');
    this.childNodes.splice(index, 1);
    child.parentNode = null;
    return child;
  };
  Element.prototype.addEventListener = function (type, listener) {
    (this._listeners[type] || (this._listeners[type] = [])).push(listener);
  };
  Element.prototype.removeEventListener = function (type, listener) {
    var list = this._listeners[type] || [];
    var index = list.indexOf(listener);
    if (index !== -1) list.splice(index, 1);
  };

  function TextNode(text, ownerDocument) {
    this.nodeType = 3;
    this.ownerDocument = ownerDocument;
    this.textContent = String(text);
    this.parentNode = null;
  }

  var documentObj = {
    _listeners: {},
    createElement: function (tag) { return new Element(tag, documentObj); },
    createTextNode: function (text) { return new TextNode(text, documentObj); },
    createDocumentFragment: function () {
      var fragment = new Element('#fragment', documentObj);
      fragment.nodeType = 11;
      return fragment;
    },
    addEventListener: function (type, listener) {
      (this._listeners[type] || (this._listeners[type] = [])).push(listener);
    },
    removeEventListener: function (type, listener) {
      var list = this._listeners[type] || [];
      var index = list.indexOf(listener);
      if (index !== -1) list.splice(index, 1);
    }
  };
  return documentObj;
}

function escapeText(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(value) {
  return escapeText(value).replace(/"/g, '&quot;');
}

var VOID_TAGS = {br: true, hr: true, img: true, input: true, meta: true, link: true};

function serializeChildren(node) {
  return (node.childNodes || []).map(serialize).join('');
}

function serialize(node) {
  if (node == null) return '';
  if (node.nodeType === 3) return escapeText(node.textContent);
  if (node.nodeType === 11) return serializeChildren(node);
  var attrs = '';
  var keys = Object.keys(node.attrs || {});
  for (var i = 0; i < keys.length; i++) attrs += ' ' + keys[i] + '="' + escapeAttr(node.attrs[keys[i]]) + '"';
  var tag = node.tagName;
  if (VOID_TAGS[tag]) return '<' + tag + attrs + '>';
  return '<' + tag + attrs + '>' + (node._text ? escapeText(node._text) : '') + serializeChildren(node) + '</' + tag + '>';
}

module.exports = {createDocument: createDocument, serialize: serialize, serializeChildren: serializeChildren};
