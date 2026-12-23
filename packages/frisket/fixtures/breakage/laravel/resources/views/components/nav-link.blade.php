@props(['active'])

@php
$classes = ($active ?? false)
            ? 'nav-link border-indigo-400 text-gray-900'
            : 'nav-link border-transparent text-gray-500';
@endphp

<a {{ $attributes->merge(['class' => $classes]) }}>
    {{ $slot }}
</a>
