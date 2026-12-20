// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { createMarkdownContent } from 'defuddle/full';
import { parseForClipAsync } from './clip-utils';
import { extractXArticle } from './x-article-extractor';

const URL_ = 'https://x.com/writer/status/2000000000000000001';

// Synthetic copy of the structure X has used since November 2026.
function article(body: string, { id = '2000000000000000001', handle = 'writer', title = 'A long article' } = {}) {
	return `<article>
		<a href="/${handle}"><img src="https://pbs.twimg.com/profile_images/1/a.jpg"></a><a href="/${handle}">Writer</a><a href="/${handle}">@${handle}</a>
		<button>显示翻译</button>
		<div dir="auto" lang="en"><span>Some thoughts</span></div>
		<div>
			<a data-article-part="cover" href="/${handle}/article/${id}/media/1"><img alt="文章封面图片" src="https://pbs.twimg.com/media/COVER?format=jpg&amp;name=medium"></a>
			<h1 data-article-part="title">${title}</h1>
			<div data-article-part="byline">12 分钟阅读</div>
			<div><style>.x{}</style><div class="x-article-body"><div data-article-body-html="">${body}</div></div></div>
		</div>
		<section><a href="/${handle}/articles">更多文章</a></section>
		<a href="/${handle}/status/${id}">4:46 · 2026年12月18日</a>
	</article>`;
}

function page(html: string, url = URL_) {
	const doc = new DOMParser().parseFromString(`<html><head><meta property="article:published_time" content="2026-12-17T20:46:29.000Z"></head><body><main><ul><li>${html}</li></ul></main></body></html>`, 'text/html');
	Object.defineProperty(doc, 'URL', { value: url });
	return doc;
}

const markdown = (body: string) => createMarkdownContent(extractXArticle(page(article(body)))!.content, URL_);

describe('extractXArticle', () => {
	it('reads the article instead of the first post linked inside it', () => {
		const result = extractXArticle(page(article('<p><a href="https://x.com/someone/status/1999999999999999999?s=20"><span>a link</span></a><span> first</span></p><p><span>The end</span></p>')))!;
		expect(result).toMatchObject({ title: 'A long article', author: '@writer', description: 'Some thoughts' });
		expect(result.content).toContain('The end');
		expect(result.content).toContain('COVER?format=jpg&amp;name=large');
		expect(result.content).not.toMatch(/分钟阅读|更多文章|显示翻译|profile_images/);
	});

	it('keeps headings, lists, links, bold text and line breaks in Markdown', () => {
		const result = markdown('<h3><span>Section</span></h3><p><span>one\ntwo </span><a href="/other"><span>link</span></a></p><ol><li value="3"><b><strong>Bold.</strong></b><span> rest</span></li></ol><pre><code class="language-ts">a\n  b</code></pre>');
		expect(result).toContain('### Section');
		expect(result).toMatch(/one\s*\n\s*two \[link\]\(https:\/\/x\.com\/other\)/);
		expect(result).toContain('3. **Bold.** rest');
		expect(result).toContain('```ts\na\n  b\n```');
	});

	it('keeps body images at full size without linking to the X viewer', () => {
		const result = markdown('<figure><div><a href="/writer/article/1/media/2"><img alt="" src="https://pbs.twimg.com/media/PIC.jpg"></a></div></figure>');
		expect(result).toContain('![](https://pbs.twimg.com/media/PIC.jpg?name=large)');
		expect(result).not.toContain('/media/2');
	});

	it('quotes embedded posts and says where a stream was', () => {
		const result = markdown('<p>Text</p><div data-slot="embedded-tweet-frame"><article><a href="/quoted/status/1888888888888888888">Dec 1</a><div dir="auto" lang="en">Quoted words</div></article></div><video src="blob:https://x.com/1" poster="https://pbs.twimg.com/media/POSTER.jpg"></video>');
		expect(result).toContain('> Quoted words');
		expect(result).toContain('[@quoted](https://x.com/quoted/status/1888888888888888888)');
		expect(result).toContain('POSTER.jpg');
		expect(result).toContain('此处有视频');
		expect(result).not.toContain('blob:');
	});

	it('drops unsafe links but keeps their text', () => {
		const result = extractXArticle(page(article('<p><a href="javascript:alert(1)" onclick="x()">label</a></p>')))!;
		expect(result.content).toContain('<p>label</p>');
	});

	it('picks the article the address points to', () => {
		const stale = article('<p>Old body</p>', { id: '1777777777777777777', handle: 'previous', title: 'Old' });
		expect(extractXArticle(page(stale + article('<p>Right body</p>')))).toMatchObject({ title: 'A long article', author: '@writer' });
		expect(extractXArticle(page(stale))).toBeNull();
	});

	it('fails instead of returning a clip without text', () => {
		expect(() => extractXArticle(page(article('')))).toThrow('X 剪藏：');
		expect(() => extractXArticle(page(article('<p>x</p>').replace('x-article-body', 'loading')))).toThrow('X 剪藏：');
	});

	it('leaves other pages, ordinary posts and the old markup to Defuddle', () => {
		expect(extractXArticle(page(article('<p>x</p>'), 'https://example.com/writer/status/2000000000000000001'))).toBeNull();
		expect(extractXArticle(page('<article><a href="/writer/status/2000000000000000001">now</a><div dir="auto" lang="en">Short</div></article>'))).toBeNull();
		expect(extractXArticle(page('<div data-testid="twitterArticleRichTextView">Old</div>'))).toBeNull();
	});

	it('reaches the shared clipping path and keeps the page date without going online', async () => {
		const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
		const result = await parseForClipAsync(page(article('<p>Body <a href="https://x.com/someone/status/1999999999999999999">x</a></p>')));
		expect(result).toMatchObject({ title: 'A long article', author: '@writer' });
		expect(result.content).toContain('Body');
		expect(result.published).toContain('2026-12-17');
		expect(fetch).not.toHaveBeenCalled();
		fetch.mockRestore();
	});
});
