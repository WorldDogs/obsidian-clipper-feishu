// X redesigned its pages in November 2026 and dropped every data-testid.
// Defuddle 0.19.13 reads redesigned posts, but not long-form articles: it treats
// the article as a short post, loses the body, and takes the first post linked
// inside the body for the author. This adapter reads the redesigned article.
// Pages that still use the old markup stay with Defuddle.

const ARTICLE_URL = /^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/\w+\/(?:status|article)\/(\d+)/;
const POST_PATH = /^(?:https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com)?\/(\w{1,15})\/(?:status|article)\/(\d+)/;
const BODY = '.x-article-body';
const TITLE = 'h1[data-article-part="title"]';
const COVER = '[data-article-part="cover"] img';
const LEAD = 'div[dir="auto"][lang]';
const EMBEDDED_POST = '[data-slot="embedded-tweet-frame"], article';
const KEPT_ATTRIBUTES = new Set(['href', 'src', 'alt', 'poster', 'controls', 'start', 'colspan', 'rowspan']);

export interface XArticle {
	title: string;
	author: string;
	description: string;
	content: string;
	wordCount: number;
}

function clean(text: string | null | undefined): string {
	return (text || '').replace(/\s+/g, ' ').trim();
}

function absoluteUrl(value: string | null, base: string): string {
	if (!value) return '';
	try {
		const url = new URL(value, base);
		return /^(?:https?|mailto):$/.test(url.protocol) ? url.href : '';
	} catch {
		return '';
	}
}

function imageUrl(value: string | null, base: string): string {
	const href = absoluteUrl(value, base);
	if (!href) return '';
	const url = new URL(href);
	if (url.hostname === 'pbs.twimg.com' && url.pathname.startsWith('/media/')) url.searchParams.set('name', 'large');
	return url.href;
}

function unwrap(element: Element) {
	element.replaceWith(...Array.from(element.childNodes));
}

// The post's own permalink, ignoring links the author placed inside the body.
function ownHandle(scope: ParentNode, id: string): string {
	for (const link of Array.from(scope.querySelectorAll('a[href]'))) {
		if (link.closest(BODY)) continue;
		const match = (link.getAttribute('href') || '').match(POST_PATH);
		if (match?.[2] === id && match[1] !== 'i') return match[1];
	}
	return '';
}

function convertEmbeddedPosts(body: Element, base: string) {
	const doc = body.ownerDocument;
	for (const post of Array.from(body.querySelectorAll(EMBEDDED_POST))) {
		// An outer frame that was already replaced takes its inner article along.
		if (!body.contains(post)) continue;
		const link = Array.from(post.querySelectorAll('a[href]'))
			.map(a => a.getAttribute('href') || '').find(href => POST_PATH.test(href));
		const text = post.querySelector(LEAD);
		if (!link && !text) continue;
		const quote = doc.createElement('blockquote');
		if (text) {
			const paragraph = doc.createElement('p');
			paragraph.append(...Array.from(text.childNodes));
			quote.append(paragraph);
		}
		for (const image of Array.from(post.querySelectorAll('img[src*="/media/"]'))) {
			quote.append(image);
		}
		if (link) {
			const source = doc.createElement('a');
			source.setAttribute('href', absoluteUrl(link, base));
			source.textContent = `@${link.match(POST_PATH)![1]}`;
			const paragraph = doc.createElement('p');
			paragraph.append(source);
			quote.append(paragraph);
		}
		post.replaceWith(quote);
	}
}

function convertMedia(body: Element, base: string, pageUrl: string) {
	const doc = body.ownerDocument;
	for (const video of Array.from(body.querySelectorAll('video'))) {
		const source = absoluteUrl(video.getAttribute('src') || video.querySelector('source')?.getAttribute('src') || '', base);
		if (source) {
			video.setAttribute('src', source);
			video.setAttribute('controls', '');
			video.replaceChildren();
			continue;
		}
		// Streams only have a blob: address, which is useless outside the page.
		const note = doc.createElement('p');
		const poster = imageUrl(video.getAttribute('poster'), base);
		if (poster) {
			const image = doc.createElement('img');
			image.setAttribute('src', poster);
			note.append(image);
		}
		const link = doc.createElement('a');
		link.setAttribute('href', pageUrl);
		link.textContent = '此处有视频，请在原文查看';
		note.append(link);
		video.replaceWith(note);
	}
	for (const image of Array.from(body.querySelectorAll('img'))) {
		const source = imageUrl(image.getAttribute('src'), base);
		if (!source) {
			image.remove();
			continue;
		}
		image.setAttribute('src', source);
		// Every image links to X's own viewer. Keep the picture, not the link.
		const anchor = image.closest('a');
		if (anchor && body.contains(anchor) && !clean(anchor.textContent)) unwrap(anchor);
	}
}

function convertText(body: Element, base: string) {
	const doc = body.ownerDocument;
	// Bold text is rendered as <b><strong>, which Markdown would mark twice.
	body.querySelectorAll('b > strong:only-child, i > em:only-child').forEach(element => {
		if (clean(element.textContent) === clean(element.parentElement?.textContent)) unwrap(element);
	});
	body.querySelectorAll('span').forEach(unwrap);
	body.querySelectorAll('ol').forEach(list => {
		const first = Number(list.querySelector(':scope > li')?.getAttribute('value'));
		if (first > 1) list.setAttribute('start', String(first));
	});
	body.querySelectorAll('a').forEach(link => {
		const href = absoluteUrl(link.getAttribute('href'), base);
		if (href) link.setAttribute('href', href);
		else unwrap(link);
	});
	body.normalize();
	// X shows line breaks with `white-space: pre-wrap`; HTML would collapse them.
	const walker = doc.createTreeWalker(body, 4 /* NodeFilter.SHOW_TEXT */);
	const broken: Text[] = [];
	while (walker.nextNode()) {
		const node = walker.currentNode as Text;
		if (node.data.includes('\n') && node.data.trim() && !node.parentElement?.closest('pre, code')) broken.push(node);
	}
	for (const node of broken) {
		node.replaceWith(...node.data.split('\n').flatMap((line, i) => i ? [doc.createElement('br'), line] : [line]));
	}
	body.querySelectorAll('p').forEach(paragraph => {
		if (!clean(paragraph.textContent) && !paragraph.querySelector('img, video')) paragraph.remove();
	});
}

function cleanBody(source: Element, base: string, pageUrl: string): Element {
	const body = source.cloneNode(true) as Element;
	body.querySelectorAll('script, style, svg, button').forEach(element => element.remove());
	convertEmbeddedPosts(body, base);
	convertMedia(body, base, pageUrl);
	convertText(body, base);
	body.querySelectorAll('*').forEach(element => {
		for (const { name, value } of Array.from(element.attributes)) {
			const language = name === 'class' && element.tagName === 'CODE' && /^language-[\w+#-]+$/.test(value);
			if (!KEPT_ATTRIBUTES.has(name) && !language) element.removeAttribute(name);
		}
	});
	return body;
}

/**
 * Read the X article that the page address points to, or return null when the
 * page isn't a redesigned X article. Throws when the article is on the page but
 * its body hasn't rendered, so a clip never looks complete without its text.
 */
export function extractXArticle(doc: Document): XArticle | null {
	const id = doc.URL.match(ARTICLE_URL)?.[1];
	if (!id) return null;

	// Other articles can be on the page: quoted ones, or the previous page while
	// X navigates. The right one has this address as its own permalink.
	const titles = Array.from(doc.querySelectorAll(TITLE));
	const scopes = [...titles, ...Array.from(doc.querySelectorAll(BODY))]
		.map(element => element.closest('article') || element.closest('main') || doc.body);
	const scope = scopes.find(candidate => ownHandle(candidate, id));
	if (!scope) return null;

	const source = scope.querySelector(BODY);
	const body = source && cleanBody(source, doc.URL, doc.URL);
	const text = clean(body?.textContent);
	if (!body || (!text && !body.querySelector('img, video'))) {
		throw new Error('X 剪藏：长文正文还没有加载出来，请等页面显示正文后重试。');
	}

	const cover = scope.querySelector(COVER);
	const coverUrl = cover && !cover.closest(BODY) ? imageUrl(cover.getAttribute('src'), doc.URL) : '';
	if (coverUrl) {
		const image = body.ownerDocument.createElement('img');
		image.setAttribute('src', coverUrl);
		body.prepend(image);
	}

	const lead = Array.from(scope.querySelectorAll(LEAD)).find(element => !element.closest(BODY));
	return {
		title: clean(scope.querySelector(TITLE)?.textContent),
		author: `@${ownHandle(scope, id)}`,
		description: clean(lead?.textContent) || text.slice(0, 140),
		content: body.innerHTML,
		wordCount: (text.match(/[\u3400-\u9fff]|[A-Za-z0-9]+/g) || []).length,
	};
}
