// Old addresses can land here on plain http. Move to the secure address before anything else loads, keeping the rest of the link.
if(location.protocol==='http:'&&/\.linksglobalpartners\.com$/.test(location.hostname)){window.stop();location.replace('https:'+location.href.slice(5))}
