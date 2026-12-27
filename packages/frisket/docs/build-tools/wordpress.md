---
title: WordPress
description: Build a trimmed stylesheet for a WordPress theme with frisket build, enqueue it from functions.php, and keep the classes WordPress writes on the body, posts, menus, comments, and blocks.
order: 15
---

# WordPress

A WordPress theme needs no bundler, so `frisket` joins it as [the command](../command.md): `frisket build` reads the theme's templates and writes one stylesheet, which the theme loads. Half of a WordPress page is written by WordPress rather than by the theme, so the `keep` list below matters more here than in most projects. Tried with WordPress 7.2, on a classic theme that styles about 120 classes, most of them WordPress's own: on 18 pages it served, from the home page to a post with comments, 44 of the theme's selectors matched an element and were dropped without that list, and none with it.

## Setup

Run everything in the theme's folder, such as `wp-content/themes/shop/`. Install `frisket`, and `lightningcss` to minify what it writes:

```sh
npm init -y
npm install -D frisket lightningcss
```

Keep `style.css` for the header WordPress reads the theme's name from, and move the rules to a file of their own, such as `css/theme.css`. A minified stylesheet has no comments, so a trimmed `style.css` would lose the header, and WordPress the theme:

```css
/*
Theme Name: Shop
Version: 1.0
*/
```

List the stylesheet and the classes WordPress writes in `frisket.config.mjs`:

```js
// frisket.config.mjs
export default {
  stylesheets: ["./css/theme.css"],
  output: "assets/theme.css",
  keep: [
    // body_class(): the kind of page
    ".{home,blog,archive,date,single,page,attachment,search,error404,paged,category,tag,author}",
    ".{logged-in,admin-bar,custom-background,wp-custom-logo,rtl}",
    // body_class() and post_class(): what the page or post is
    /^(archive|author|category|format|page|paged|post|postid|single|status|tag|tax|term|type)-/,
    ".{post,sticky,hentry,has-post-thumbnail,post-password-required}",
    // wp_nav_menu() and wp_list_pages()
    /^(menu-item|page_item|current[-_])/,
    ".sub-menu",
    // Comments and their form
    /^comment-/,
    ".{comment,children,parent,depth-{1..5},bypostauthor,avatar,says,fn,reply,required,submit,form-submit}",
    // get_search_form()
    /^search-/,
    // Pagination
    ".{navigation,pagination,nav-links,page-numbers,current,dots,next,prev}",
    // Widget areas
    /^widget/,
    // Blocks, and what the editor writes in a post
    /^(wp-(block|element|caption)|has-|is-|align|gallery)/,
    ".{custom-logo,custom-logo-link,screen-reader-text}",
  ],
};
```

Leave out the lines of what your theme does not style or does not have, such as comments. Each entry only keeps rules your stylesheet holds, so one too many costs a few bytes and one too few a broken menu. A pattern can also keep a name of your own, as `/^page-/` keeps an unused `.page-header`.

Load the stylesheet from `functions.php`:

```php
<?php
// functions.php
add_action( 'wp_enqueue_scripts', function () {
	wp_enqueue_style(
		'shop',
		get_theme_file_uri( 'assets/theme.css' ),
		array(),
		filemtime( get_theme_file_path( 'assets/theme.css' ) )
	);
} );
```

A template uses the class:

```php
<?php get_header(); ?>
<main class="widget"><?php the_content(); ?></main>
<?php get_footer(); ?>
```

## Check it

Run `npx frisket build`. It prints the path and size of `assets/theme.css`, which holds the `.widget` rule and no `.gadget`.

## What to know

**Classes in your own PHP are found.** A class in a template's HTML, in `post_class( 'card' )`, or in an option such as `'menu_class' => 'nav-list'` needs no entry. Element rules such as `.entry-content blockquote` stay as well, since a template that prints with PHP can print any element, as [Components and template output](../finding-classes.md#components-and-template-output) explains.

**A block's own classes are found; the ones its other settings make are not.** In `<!-- wp:post-title {"className":"big-title"} /-->`, `frisket` reads `className` and keeps `.big-title`. WordPress also turns settings such as `"align":"wide"` and `"textColor":"primary"` into classes, `alignwide` and `has-primary-color`, which the template never writes. The patterns in `keep` above cover those.

**Posts, plugins, and settings live elsewhere.** A class typed into a block's "Additional CSS class(es)" field is in the database, and a plugin's are in its own folder. Name the first in `keep`. For a plugin whose markup you style, name its templates in `content`, such as `"../../plugins/shop-reviews/templates/**/*.php"`, or its classes in `keep`.

**Test the pages WordPress serves.** The [check](../command.md#checking-the-built-pages) compares what the trim removed with real pages, which shows a class missing from `keep`. Save one page of each kind the theme has, from a local copy of the site, and check them:

```sh
npm install -D htmlparser2 css-select
mkdir -p /tmp/pages
curl -s "http://localhost:8080/" -o /tmp/pages/home.html
curl -s "http://localhost:8080/?s=shoes" -o /tmp/pages/search.html
curl -s "http://localhost:8080/no-such-page" -o /tmp/pages/404.html
npx frisket check --pages "/tmp/pages/*.html"
```

**Ship the theme without `node_modules`.** The site needs `assets/theme.css` and none of the build, so leave `node_modules`, `package.json`, and `css/` out of the theme you upload.

## While you work

Run `npx frisket build --watch` beside your local site. A class you add to a template gets its rule as soon as you save, and the next page load picks it up, since `filemtime()` changes the stylesheet's address. [Watching](../command.md#watching) explains what it follows.

## Next

[The command](../command.md) lists every option and error. [Troubleshooting](../troubleshooting.md) starts from a rule that is missing or one that should be gone.
