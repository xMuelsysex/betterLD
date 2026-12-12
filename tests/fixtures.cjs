// 仅模拟列表、主题模型和正文挂载。布局、设置、时间轴与分支均由打包扩展实现。
const header = '<header class="d-header"><div class="contents"><div class="panel"></div></div></header>';
const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

function list() {
  const topics = [101, 102].map(id => ({ id, creator: { id, username: `fixture${id}` } }));
  return `<!doctype html><meta charset="utf-8">${header}
    <main id="main-outlet"><div class="container"><div class="list-container">
    <table class="topic-list"><thead><tr><th>主题</th></tr></thead><tbody>
    ${topics.map(({ id }) => `<tr class="topic-list-item" data-topic-id="${id}"><td class="main-link topic-list-data">
      <a class="title raw-link" href="/t/fixture/${id}">Fixture ${id}</a></td></tr>`).join('')}
    </tbody></table></div></div></main>
    <script>(${installModel})({topics:${JSON.stringify(topics)},users:[]})</script>`;
}

function topic(count, depth) {
  const posts = Array.from({ length: count }, (_, index) => ({
    id: 10200 + index, topic_id: 102, post_number: index + 1, post_type: 1,
    reply_to_post_number: index > 1 && index <= depth ? index : null,
    username: 'fixture102', user_id: 102, name: 'Fixture',
    created_at: '2026-01-01T12:00:00Z', updated_at: '2026-01-01T12:00:00Z',
    cooked: `<p>Floor ${index + 1}</p><details><summary>show</summary>detail</details><img width="50" height="40" src="${pixel}">`
  }));
  return `<!doctype html><meta charset="utf-8"><title>Fixture 102</title>
    <style>body{padding:70px 60px}.container.posts{width:78%}article{min-height:220px}
    .topic-timeline{position:fixed;top:100px;right:28px;width:120px;z-index:9}.timeline-scrollarea{min-height:150px}</style>
    ${header}<main id="main-outlet"><div id="topic-title"><div class="title-wrapper">
    <h1 data-topic-id="102"><a class="fancy-title" href="/t/fixture/102">Fixture 102</a></h1></div></div>
    <div class="container posts"><div><div class="post-stream">
    ${posts.map(p => `<article id="post_${p.post_number}">Native ${p.post_number}</article>`).join('')}
    </div></div></div><div class="topic-timeline"><div class="timeline-scrollarea"></div></div>
    <div id="topic-footer-buttons"><div class="topic-footer-main-buttons"></div></div></main>
    <script>(${installModel})({posts:${JSON.stringify(posts)}})</script>`;
}

// 在合成页面的主世界运行，不读取扩展内部状态。
function installModel({ topics, users, posts }) {
  const services = {
    'service:router': { currentRouteName: posts ? 'topic.fromParams' : 'discovery.latest' },
    'route:discovery.latest': { currentModel: { topics, users } },
    'service:app-events': { on() {}, off() {} }, 'service:current-user': null,
    'service:screen-track': { setOnscreen() {} }, 'service:site-settings': {}, 'service:user-status': { isEnabled: false }
  };
  if (posts) {
    const controller = {
      model: {
        id: 102, title: 'Fixture 102', highest_post_number: posts.length, posts_count: posts.length,
        details: { created_by: { username: 'fixture102' }, can_create_post: false },
        postStream: {
          posts, loadedPosts: posts, stream: posts.map(p => p.id), userFilters: [], filteredPostsCount: posts.length,
          loadingFilter: false, findLoadedPost: id => posts.find(p => String(p.id) === String(id)), closestDaysAgoFor: () => null
        }
      },
      // 不提供 currentPostNumber，且帖子 ID 不等于楼号。
      currentPostId: posts[0].id,
      currentPostChanged({ post }) { this.currentPostId = post.id; }, currentPostScrolled() {}
    };
    services['controller:topic'] = controller;
    document.addEventListener('click', event => {
      const link = event.target.closest('a.betterld-reply-tree__number');
      if (!link || event.defaultPrevented) return;
      const floor = Number(new URL(link.href).pathname.split('/').at(-1));
      event.preventDefault();
      history.pushState({}, '', link.href);
      controller.currentPostId = posts[floor - 1].id;
      document.querySelector('#post_' + floor).scrollIntoView();
      window.dispatchEvent(new Event('scroll'));
    });
  }
  const owner = { lookup: key => services[key], ownerInjection: () => ({}) };
  const modules = {
    'discourse/lib/url': { default: { routeTo() {} } }, 'discourse/lib/get-owner': { getOwnerWithFallback: () => owner },
    'discourse/lib/transformer': { applyValueTransformer: (_, value) => value },
    'discourse/lib/avatar-flair': {}, 'discourse/lib/icon-library': {},
    'discourse/models/user': { default: { create: data => ({ ...data, on() {}, off() {}, destroy() {} }) } },
    '@ember/component': {
      default: { extend: spec => ({ create: () => ({
        appendTo() {
          for (const { element, component } of spec.renderGlimmer._registrations) {
            if (component.args.post) element.innerHTML = component.args.post.cooked;
          }
        }, destroy() {}
      }) }) }, getComponentTemplate() {}, setComponentTemplate() {}
    },
    '@glimmer/component': { default: class {} }, 'discourse/components/post/cooked-html': { default: class {} },
    'discourse/components/render-glimmer-container': { default: class {} }, 'ember-curry-component': { default: (Component, args) => ({ Component, args }) },
    '@ember/runloop': { join: fn => fn() }, '@ember/template-factory': { createTemplateFactory: () => null },
    'discourse/components/topic-map/index': { default: class {} }, 'discourse/components/topic-timeline/container': { timelineDate: d => d.toISOString().slice(0, 10) },
    jquery: { default: () => ({ on() {}, off() {} }) }
  };
  window.require = key => {
    if (!(key in modules)) throw Error('Missing fixture module: ' + key);
    return modules[key];
  };
}

module.exports = { list, topic };
