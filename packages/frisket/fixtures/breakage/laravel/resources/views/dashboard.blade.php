<!doctype html>
<html>
    <body>
        <nav>
            <x-nav-link :href="route('dashboard')" :active="true">Dashboard</x-nav-link>
            <x-nav-link :href="route('reports')">Reports</x-nav-link>
        </nav>
        <x-dropdown>
            <x-slot name="content">Log out</x-slot>
        </x-dropdown>
    </body>
</html>
