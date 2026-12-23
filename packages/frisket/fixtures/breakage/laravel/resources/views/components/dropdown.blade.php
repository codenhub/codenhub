@props(['align' => 'right', 'width' => '48'])

@php
$alignment = match ($align) {
    'left' => 'origin-top-left start-0',
    default => 'origin-top-right end-0',
};

$size = match ($width) {
    '48' => 'w-48',
    default => $width,
};
@endphp

<div class="dropdown">
    <div class="menu {{ $size }} {{ $alignment }}">{{ $content }}</div>
</div>
