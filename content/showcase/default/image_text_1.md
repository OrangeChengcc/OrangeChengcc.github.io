---
show: true
width: 4
date: 2020-01-12 00:01:00 +0800
build:
  render: never
---
<div>
  <img data-src="{{< asset "/assets/images/covers/cover1.jpg" >}}" class="lazy w-100 rounded-xl" src="{{< asset "/assets/images/empty_300x200.png" >}}">

  <div class="card-img-overlay" style="overflow: scroll; background: rgb(255,255,255,0.8)">
    <h5 class="card-title">Image Lazyload</h5>
    <p class="card-text">
      It is highly recommended to use lazyload for images to improve page loading speed, especially for pages with many images.
      Example code snippet:
    </p>
    <p class="card-text">
      
      <code>&lt;img data-src=&quot;[Image URL]&quot; class=&quot;lazy w-100 rounded-xl&quot; src=&quot;/assets/images/empty_300x200.png&quot;&gt;</code>
      
    </p>
  </div>
</div>
