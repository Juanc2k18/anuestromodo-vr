import { getCollection } from 'astro:content';

const rooms = await getCollection('rooms');
export const room = rooms.find(({ id }) => id === 'prototype')?.data;
